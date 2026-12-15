import { useState } from 'react';
import { Toggle, TextAction } from '@/ui/Controls';
import { campusToolGroups, readToolPreferences, writeToolPreferences, type LocalRuntimeSnapshot, type ToolPreferences } from './toolCatalog';
import RemoteMcpSettings from './RemoteMcpSettings';
import { assistant as copy } from '../../../design/strings.json';
import { runtimeDownload } from '../../../product.json';

type Props = { free: boolean; preferences: ToolPreferences; runtime: LocalRuntimeSnapshot; refresh: () => void };

export default function ToolSettings({ free, preferences, runtime, refresh }: Props) {
    const [error, setError] = useState('');
    function save(next: ToolPreferences) {
        try { writeToolPreferences(next); setError(''); }
        catch { setError('工具设置暂时无法保存。'); }
    }
    function toggleCampus(name: string) {
        const current = readToolPreferences();
        const values = new Set(current.disabledCampus);
        if (values.has(name)) values.delete(name); else values.add(name);
        save({ ...current, disabledCampus: [...values] });
    }
    const connecting = runtime.state === 'unknown' || runtime.state === 'disabled';
    const connected = runtime.state === 'ready';
    return <>
        <h3 className="sh">{copy.campusTools}</h3>
        {campusToolGroups.map(group => <details className="tool-settings-group" key={group.label}>
            <summary className="kv"><span className="v">{group.label}</span><small>{Object.keys(group.tools).filter(name => !preferences.disabledCampus.includes(name)).length} 项已启用</small></summary>
            {Object.entries(group.tools).map(([name, label]) => <button type="button" className="kv" key={name} role="switch" aria-checked={!preferences.disabledCampus.includes(name)} onClick={() => toggleCampus(name)}>
                <span className="v">{label}</span><Toggle on={!preferences.disabledCampus.includes(name)} />
            </button>)}
        </details>)}
        <RemoteMcpSettings />
        <h3 className="sh gap">{copy.experiments}</h3>
        <div className="kv runtime-row">
            <span className="v">{copy.runtime}<span className="runtime-beta">{copy.beta}</span></span>
            <a data-astro-prefetch="false" href={runtimeDownload} target="_blank" rel="noopener noreferrer" aria-label="下载 Local Runtime">{copy.download}</a>
            <button type="button" role="switch" aria-label={copy.runtime} aria-checked={preferences.localRuntime} onClick={() => save({ ...readToolPreferences(), localRuntime: !preferences.localRuntime })}>
                <Toggle on={preferences.localRuntime} />
            </button>
        </div>
        {preferences.localRuntime && <>
            <p role="status" className="fine">
                {connecting ? '正在连接…' : runtime.state === 'unauthorized' ? '请在浏览器扩展中为本站授权。' : !connected ? '未连接。请启动 Local Runtime 并启用浏览器扩展。' :
                    runtime.granted.length ? '已连接 · 已授权 ' + runtime.granted.length + ' 项工具' : '已连接。请在浏览器扩展中为本站授权工具。'}
                {!connecting && <TextAction onClick={refresh}>{connected ? '刷新' : '重试'}</TextAction>}
            </p>
            {connected && runtime.granted.length > 0 && <>
                {free && <p className="fine">切换到自己的模型服务后即可调用。</p>}
                {runtime.granted.map(tool => <div className="kv" key={tool.capability} title={tool.definition.function.description}>
                    <span className="v">{tool.label}</span>
                    <small className={tool.readOnly ? 'tool-effect' : 'tool-effect writes'}>{tool.readOnly ? '只读' : '会改动'}</small>
                </div>)}
            </>}
        </>}
        {error && <p role="alert" className="fine">{error}</p>}
    </>;
}
