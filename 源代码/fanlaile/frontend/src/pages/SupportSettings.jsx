import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAsk } from '../design/ActionDialog';
import { Icon } from '../icons';

const path = '/admin/support/config';

export default function SupportSettings() {
  const ask = useAsk();
  const [config, setConfig] = useState(null);
  const [saved, setSaved] = useState(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.get(path).then(r => {
      setConfig(r.config);
      setSaved(r.config);
    }).catch(e => setError(e.message));
  }, []);

  function edit(changes) {
    setConfig(c => ({ ...c, ...changes }));
    setNotice('');
    setError('');
  }

  const providers = useMemo(() => config?.providers || [], [config]);
  const current = providers.find(p => p.key === config?.provider) || providers[0] || null;
  const models = current?.models || config?.models || [];
  const defaultEndpoint = current?.endpoint || config?.defaultEndpoint || '';
  const isCustom = !!(current?.custom || (!models.length && !defaultEndpoint));
  const endpointChanged = !!saved && (config.endpoint || '').trim() !== (saved.endpoint || '').trim();
  const providerChanged = !!saved && config.provider !== saved.provider;
  const needNewKey = providerChanged || endpointChanged;

  function changeProvider(key) {
    const info = providers.find(p => p.key === key);
    if (!info) return;
    setSecret('');
    edit({
      provider: key,
      endpoint: info.endpoint || '',
      model: info.models?.[0] || '',
    });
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
      const payload = {
        provider: config.provider,
        endpoint: (config.endpoint || '').trim(),
        enabled: config.enabled,
        model: config.model,
        timeout: config.timeout,
        apiKey: secret.trim(),
      };
      const result = action === 'clear' ? await api.post(path, { clearKey: true }) :
        await api.post(path + (action === 'test' ? '/test' : ''), payload);
      if (result.config) {
        setConfig(result.config);
        setSaved(result.config);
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
      <p className="fl-meta">
        支持 DeepSeek、OpenAI、通义千问、智谱 GLM、Kimi、硅基流动以及自定义 OpenAI 兼容接口。
        模型仅负责识别问题意图，订单和金额由平台核实；关闭后仍可使用本地知识库和人工工单。
      </p>
      <form className="fl-form" style={{maxWidth:620, marginTop:18}} onSubmit={e => {e.preventDefault(); submit('save');}}>
        <label className="fl-label">
          <input type="checkbox" checked={config.enabled} disabled={!!busy}
            onChange={e => edit({ enabled: e.target.checked })} /> 启用远程意图识别
        </label>
        {config.blocked && <div role="alert">服务器已禁用外部调用，请检查 AI_SERVICE_ENABLED。</div>}
        <label className="fl-field"><span className="fl-label">模型服务商 / API 类型</span>
          <select className="fl-input" disabled={!!busy} value={config.provider || 'deepseek'}
            onChange={e => changeProvider(e.target.value)}>
            {providers.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          <span className="fl-hint">切换服务商会自动填入默认接口地址与推荐模型，需要重新填写对应的 API Key。</span>
        </label>
        <label className="fl-field"><span className="fl-label">API 接口地址（Chat Completions）</span>
          <input className="fl-input" disabled={!!busy} value={config.endpoint || ''}
            placeholder={isCustom ? '如 https://your-api.example.com/v1/chat/completions' : defaultEndpoint}
            onChange={e => edit({ endpoint: e.target.value })} />
          <span className="fl-hint">
            默认：{defaultEndpoint || '自定义接口需填写完整地址'}；也可填写代理/镜像地址。
          </span>
        </label>
        <label className="fl-field"><span className="fl-label">客服模型</span>
          {models.length ? (
            <select className="fl-input" disabled={!!busy} value={config.model || models[0]}
              onChange={e => edit({ model: e.target.value })}>
              {models.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : (
            <input className="fl-input" disabled={!!busy} maxLength={80} value={config.model || ''}
              placeholder="输入模型名称，如 gpt-4o-mini / qwen-plus / my-model"
              onChange={e => edit({ model: e.target.value })} />
          )}
          <span className="fl-hint">
            {models.length ? '接口需兼容 OpenAI Chat Completions（Bearer 认证 + JSON 返回）。' : '自定义接口需填写服务端支持的模型名称。'}
          </span>
        </label>
        <label className="fl-field"><span className="fl-label">API Key · {origin[config.keySource]}</span>
          <input className="fl-input" type="password" autoComplete="new-password" maxLength={256}
            placeholder={needNewKey ? '切换服务商或接口地址后，请重新输入 API Key'
              : config.hasKey ? '留空保留原密钥，输入新密钥可替换' : '输入 API Key'} disabled={!!busy}
            value={secret} onChange={e => {setSecret(e.target.value); setNotice(''); setError('');}} />
          <span className="fl-hint">服务端加密保存，不回显。测试连接将发送一条固定问题，可能产生费用。</span>
        </label>
        {needNewKey && !secret.trim() && <p className="fl-hint" role="alert">已修改服务商或接口地址，提交或测试前请重新填写对应的 API Key。</p>}
        {config.keySource === 'admin' && !config.hasKey && <p role="alert">无法解密，请恢复服务端加密密钥或重新填写 API Key。</p>}
        <label className="fl-field"><span className="fl-label">请求超时（3–30 秒）</span>
          <input className="fl-input" type="number" min="3" max="30" required disabled={!!busy}
            value={config.timeout} onChange={e => edit({timeout:e.target.value})} />
        </label>
        <div className="fl-card ai-profile">
          <b>固定身份 · 饭小助</b>
          <p style={{margin:'8px 0'}}>{config.identity}</p>
          <span className="fl-hint">身份问题由平台直接回答，切换服务商或模型不会改变自我介绍。</span>
        </div>
        <div className="fl-actions">
          <button type="submit" className="fl-btn fl-btn-primary" disabled={!!busy}>保存配置</button>
          <button type="button" className="fl-btn fl-btn-ghost"
            disabled={!!busy || config.blocked || (needNewKey ? !secret.trim() : (!config.hasKey && !secret.trim()))}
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
