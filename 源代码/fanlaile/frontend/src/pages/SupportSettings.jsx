import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAsk } from '../design/ActionDialog';
import { Icon } from '../icons';

const path = '/admin/support/config';

export default function SupportSettings() {
  const ask = useAsk();
  const [config, setConfig] = useState(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.get(path).then(r => setConfig(r.config)).catch(e => setError(e.message));
  }, []);

  function edit(changes) {
    setConfig({ ...config, ...changes });
    setNotice('');
    setError('');
  }

  async function submit(action) {
    if (busy) return;
    if (action === 'clear' && !await ask({
      title: '确认清除密钥？', description: '删除管理员保存的密钥并停用远程识别。服务器环境变量不会被删除。',
      danger: true, confirm: '确认清除',
    })) return;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      const result = action === 'clear' ? await api.post(path, { clearKey: true }) :
        await api.post(path + (action === 'test' ? '/test' : ''), {
          enabled: config.enabled, model: config.model, timeout: config.timeout, apiKey: secret.trim(),
        });
      if (result.config) {
        setConfig(result.config);
        setSecret('');
      }
      setNotice(result.message || (action === 'clear' ? '已清除，当前使用本地知识库。' : '配置已保存，对下一条提问生效。'));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  if (!config) return <p role="status">{error || '正在读取配置…'}</p>;
  const origin = { admin: '管理员已保存', env: '服务器环境变量', none: '未配置密钥' };
  return (
    <section className="fl-panel support-config">
      <h2><Icon name="sparkles" size={20} />饭小助 · 模型配置</h2>
      <p className="fl-meta">DeepSeek 负责识别问题，订单和金额由平台核实。关闭后仍可使用本地知识库和人工工单。</p>
      <form className="fl-form" style={{maxWidth:620, marginTop:18}} onSubmit={e => {e.preventDefault(); submit('save');}}>
        <label className="fl-label">
          <input type="checkbox" checked={config.enabled} disabled={!!busy}
            onChange={e => edit({ enabled: e.target.checked })} /> 启用远程意图识别
        </label>
        {config.blocked && <div role="alert">服务器已禁用外部调用，请检查 AI_SERVICE_ENABLED。</div>}
        <label className="fl-field"><span className="fl-label">DeepSeek API 地址</span>
          <input className="fl-input" readOnly value={config.endpoint} />
        </label>
        <label className="fl-field"><span className="fl-label">客服模型</span>
          <select className="fl-input" disabled={!!busy} value={config.model} onChange={e => edit({ model: e.target.value })}>
            {config.models.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="fl-field"><span className="fl-label">API Key · {origin[config.keySource]}</span>
          <input className="fl-input" type="password" autoComplete="new-password" maxLength={256}
            placeholder={config.hasKey ? '留空保留原密钥，输入新密钥可替换' : '输入 API Key'} disabled={!!busy}
            value={secret} onChange={e => {setSecret(e.target.value); edit({});}} />
          <span className="fl-hint">服务端加密保存，不回显。测试连接将发送一条固定问题，可能产生费用。</span>
        </label>
        {config.keySource === 'admin' && !config.hasKey && <p role="alert">无法解密，请恢复服务端加密密钥或重新填写 API Key。</p>}
        <label className="fl-field"><span className="fl-label">请求超时（3–30 秒）</span>
          <input className="fl-input" type="number" min="3" max="30" required disabled={!!busy}
            value={config.timeout} onChange={e => edit({timeout:e.target.value})} />
        </label>
        <div className="fl-card ai-profile">
          <b>固定身份 · 饭小助</b>
          <p style={{margin:'8px 0'}}>{config.identity}</p>
          <span className="fl-hint">身份问题由平台直接回答，切换模型不会改变自我介绍。</span>
        </div>
        <div className="fl-actions">
          <button type="submit" className="fl-btn fl-btn-primary" disabled={!!busy}>保存配置</button>
          <button type="button" className="fl-btn fl-btn-ghost" disabled={!!busy || config.blocked || (!config.hasKey && !secret.trim())}
            onClick={() => submit('test')}>{busy === 'test' ? '连接中…' : '测试连接'}</button>
          {config.keySource === 'admin' && <button type="button" className="fl-link-btn" disabled={!!busy}
            onClick={() => submit('clear')}>清除密钥</button>}
        </div>
        {error && <p role="alert" style={{color:'#aa2812'}}>{error}</p>}
        {notice && <p role="status" style={{color:'#176040'}}>{notice}</p>}
        {config.updatedAt && <span className="fl-hint">保存时间 {config.updatedAt}</span>}
      </form>
    </section>
  );
}
