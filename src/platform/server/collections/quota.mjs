import { randomInt } from '../crypto.mjs';
import { fail } from '../common.mjs';
import { isConflict } from '../store.mjs';
import { collectionKeys as keys, mapConcurrent, revisionKey, studentId } from './records.mjs';

export const uploadSeconds = 300;
export const confirmationMillis = 60 * 60 * 1000;
// An attempt may hold its place only while whoever finishes it can still be alive. Before saving that is the student's
// page, which the server cannot observe, so the student's next attempt replaces it. While saving it is a platform
// function, which lives at most this long; a save that has not landed by then never will.
const settlementMillis = 5 * 60 * 1000;

function recordKey(itemId, roundId, entry) {
  return revisionKey(keys.submission(itemId, roundId, entry.submissionId), entry.expectedRevision + 1);
}

async function initialRoundQuota(repo, itemId, roundId) {
  const heads = await repo.heads(keys.round(itemId, roundId));
  const records = await mapConcurrent([...heads.values()], 24, repo.readRevision);
  const completed = Object.fromEntries(records.map((row) => [row.id, studentId(row.studentId)]));
  return { completed, active: {} };
}

export function roundQuota(repo, itemId, roundId, now) {
  const prefix = keys.quota(itemId, roundId);
  const read = async () => (await repo.latest(prefix)) ?? initialRoundQuota(repo, itemId, roundId);

  async function update(change, firstSnapshot) {
    for (let attempt = 0; attempt < 18; attempt++) {
      // A snapshot just read or written by this request can attempt the next
      // revision directly. A competing writer takes that key and forces a reread.
      const state = attempt === 0 && firstSnapshot ? structuredClone(firstSnapshot) : await read();
      const result = await change(state);
      if (!result.write) return result.value;
      state.revision = (state.revision ?? 0) + 1;
      try {
        await repo.putNew(revisionKey(prefix, state.revision), state);
        return result.value;
      } catch (error) {
        if (!isConflict(error)) throw error;
        await new Promise((resume) => setTimeout(resume, randomInt(4, 19) * (1 + Math.floor(attempt / 3))));
      }
    }
    fail(409, 'REVISION_CONFLICT', '提交人数较多，请稍后重试。');
  }

  async function prune(state) {
    const instant = now();
    const reconcilable = Object.values(state.active).filter((entry) => entry.phase === 'saving' || instant >= entry.expiresAt);
    let changed = false;
    await mapConcurrent(reconcilable, 20, async (entry) => {
      const record = await repo.get(recordKey(itemId, roundId, entry));
      const committed = record?.receiptId === entry.id;
      const expired = entry.phase === 'saving' ? instant >= entry.savingSince + settlementMillis : instant >= entry.expiresAt;
      if (committed) state.completed[entry.submissionId] = entry.studentId;
      if (record || expired) {
        delete state.active[entry.id];
        changed = true;
      }
    });
    return changed;
  }

  // `snapshot` is a quota state read while the request did its other reads, so the reservation is one write.
  async function reserve(entry, round, snapshot) {
    return update(async (state) => {
      let changed = await prune(state);
      const current = state.active[entry.id];
      if (current) return { write: changed, value: { entry: current, state } };
      const own = Object.values(state.active).filter((row) => row.studentId === entry.studentId)
        .sort((a, b) => a.expiresAt - b.expiresAt);
      const replaced = (row) => { delete state.active[row.id]; changed = true; };
      if (round.submissionMode === 'replace') {
        for (const row of own.filter((row) => row.submissionId === entry.submissionId)) {
          if (row.phase === 'saving') fail(409, 'SUBMISSION_PENDING', '上一份提交正在保存，请几秒后重试。');
          replaced(row);
        }
      } else {
        const completed = Object.values(state.completed).filter((sid) => sid === entry.studentId).length;
        let held = own.length;
        for (const row of own) {
          if (completed + held < round.maxPerUser) break;
          if (row.phase !== 'saving') { replaced(row); held--; }
        }
        if (completed + held >= round.maxPerUser) fail(409, 'USER_LIMIT_REACHED', '你已达到本轮提交上限。');
      }
      const active = Object.values(state.active);
      const occupied = new Set([...Object.keys(state.completed), ...active.map((row) => row.submissionId)]);
      if (!occupied.has(entry.submissionId) && occupied.size >= round.maxSubmissions) {
        fail(409, 'COLLECTION_FULL', '本轮已达到提交上限，或剩余名额正在上传。');
      }
      state.active[entry.id] = entry;
      return { write: true, value: { entry, state } };
    }, snapshot);
  }

  async function authoriseSave(id, snapshot) {
    return update(async (state) => {
      const entry = state.active[id];
      if (!entry || now() >= entry.expiresAt) fail(410, 'SUBMISSION_EXPIRED', '本次提交已取消或过期。');
      if (entry.phase === 'saving') return { value: state };
      entry.phase = 'saving';
      entry.savingSince = now();
      return { write: true, value: state };
    }, snapshot);
  }

  async function saved(id, snapshot) {
    return update(async (state) => {
      const entry = state.active[id];
      if (!entry) return {};
      state.completed[entry.submissionId] = entry.studentId;
      delete state.active[id];
      return { write: true };
    }, snapshot);
  }

  async function cancel(id, snapshot) {
    return update(async (state) => {
      const entry = state.active[id];
      if (!entry) return { value: false };
      if (entry.phase === 'saving') fail(409, 'SUBMISSION_PENDING', '提交正在确认，请稍后重试。');
      delete state.active[id];
      return { write: true, value: true };
    }, snapshot);
  }

  async function discard(id, snapshot) {
    return update(async (state) => {
      if (!state.active[id]) return {};
      delete state.active[id];
      return { write: true };
    }, snapshot);
  }

  async function status() {
    return update(async (state) => ({ write: await prune(state), value: {
      active: Object.keys(state.active).length, completed: Object.keys(state.completed).length,
    } }));
  }

  return { reserve, authoriseSave, saved, cancel, discard, status, read };
}
