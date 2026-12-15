import { shortCourses } from '../../../design/strings.json';
import { roomInfo } from './rooms';
// How names are shortened for display. Rooms the map has are "仙林/教4-309", others "三牌楼:教学主楼301"; floors are "仙林/教4/3".
const short = new Map(Object.entries(shortCourses));
export const courseName = (name: string) => name.replace(/[（(].*?[)）]/g, '').trim() || name.trim();
export const courseShort = (name: string) => short.get(courseName(name)) ?? courseName(name);
/** A slash means the map has it. */
export const unplaced = (room: string | null | undefined) => !room || !roomInfo(room).placed;
/** A room in the teaching office's list, on the map or not; anything else is only a written place. */
export const isRoom = (room: string | null | undefined) => Boolean(room && roomInfo(room).room);
export const roomLabel = (room: string | null | undefined) => (room ?? '').replace(/^[^/:]*[/:]/, '').replaceAll('/', ' ');
export const roomShort = (room: string | null | undefined) => roomLabel(room).replace(/^教/, '');
/**
 * A place as a tight tile says it: the building's word set against its rooms, which then break as a pair, and a run of
 * rooms as the first and how many. What the building is called is the data's (the data release's labs), not this.
 */
export const compactPlace = (place: string) => place.replace(/^([^\d\s/-]+)[-\s]+(?=\d)/, '$1')
    .replace(/\d+(?:\/\d+){2,}/g, rooms => `${rooms.split('/')[0]}等${rooms.split('/').length}间`);
/** The building of a room id; the id itself when it is not a room. */
export const buildingOf = (id: string) => {
    const slash = id.indexOf('/');
    if (slash < 0) return id;
    const rest = id.slice(slash + 1);
    const cut = rest.search(/[-/]/);
    return cut < 0 ? id : id.slice(0, slash + 1 + cut);
};
