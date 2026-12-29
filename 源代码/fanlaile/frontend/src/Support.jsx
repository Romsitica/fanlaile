import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Icon } from './icons';
import { useAuth } from './auth';
import './support.css';

const prompts = {
  customer: ['我的订单到哪了', '配送费怎么算', '退款流程', '满减能叠加吗', '餐品洒了'],
  merchant: ['今天营业额', '明天怎么备货', '如何改价', '出餐流程', '如何设置优惠'],
  rider: ['我的配送任务', '先送哪一单', '联系不上顾客', '商家没出餐'],
};
const states = { open: '待受理', working: '处理中', resolved: '已回复' };
const roles = { customer: '食客', merchant: '商家', rider: '骑手' };

export default function Support() {
  const { user } = useAuth();
  return user ? <Panel key={user.id} role={user.role} /> : null;
}

function Panel({ role }) {
  const admin = role === 'admin';
  const [open, show] = useState(() => location.hash === '#support');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [orderId, setOrder] = useState('');
  const [draft, setDraft] = useState({});
  const [done, setDone] = useState(false);
  const log = useRef(null);
  const modal = useRef(null);
  const version = useRef(0);
  const endpoint = admin ? '/admin/support' : '/support';

  async function refresh() {
    const n = ++version.current;
    try {
      const next = await api.get(endpoint);
      if (n === version.current) setData(next);
    } catch (err) {
      if (n === version.current) setError(err.message);
    }
  }
  useEffect(() => {
    if (!open) return;
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 8000);
    const dialog = modal.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      clearInterval(timer);
    };
  }, [open]);
  const messages = data?.messages || [];
  useEffect(() => {
    if (log.current && !admin) log.current.scrollTop = log.current.scrollHeight;
  }, [open, messages.at(-1)?.id, messages.filter(m => m.reply).length]);

  async function send(payload, id) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post(endpoint + (id ? '/' + id : ''), payload);
      if (!id && (payload.question === text.trim() || payload.question.startsWith('转人工：'))) setText('');
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const ask = question => question && send({ question, orderId });
  const tickets = data?.tickets || [];
  const active = tickets.filter(t => t.ticket !== 'resolved');
  const title = admin ? '客服工作台' : '饭小助';
  return (
    <>
    <button type="button" className="cs-launch" onClick={() => show(true)} aria-label={title} title={title} aria-haspopup="dialog">
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M3 14v-3a9 9 0 0 1 18 0v5a5 5 0 0 1-5 5h-4M3 11h4v7H5a2 2 0 0 1-2-2zM21 11h-4v6h4"/>
      </svg><span>{title}</span>
    </button>
    {open && <dialog className="cs-panel" aria-label={title} ref={modal}
      onCancel={(e) => { e.preventDefault(); show(false); }}
      onClick={(e) => { if (e.target === modal.current) show(false); }}>
      <header><i><Icon name={admin ? 'message' : 'sparkles'} size={21} /></i><div><strong>{title}</strong>
        <small>{admin ? '平台人工服务' : roles[role] + '服务 · ' + (data?.ai ? '智能问答' : '本地知识库')}</small></div>
        <button aria-label="刷新客服" onClick={refresh}><Icon name="refresh" size={16} /></button>
        <button aria-label="关闭客服" onClick={() => show(false)}><Icon name="x" size={17} /></button>
      </header>
      {error && <div role="alert">{error}</div>}
      <section ref={log}>
        {!data ? <p>正在读取服务记录…</p> : admin ? <>
          <p>共 {data.stats.total} 次问答 · {data.stats.rated} 次反馈 · {data.stats.good} 次有帮助</p>
          <nav><button aria-pressed={!done} onClick={() => setDone(false)}>待跟进 {active.length}</button>
            <button aria-pressed={done} onClick={() => setDone(true)}>近期已回复</button></nav>
          {!tickets.some(t => (t.ticket === 'resolved') === done) && <p>暂无此类工单</p>}
          {tickets.filter(t => (t.ticket === 'resolved') === done).map(t =>
            <article key={t.id}>
              <small>#{t.id} · {roles[t.role]} · {t.time} · {states[t.ticket]}</small>
              {t.order && <small>关联订单 {t.order}</small>}
              <b>{t.question}</b><p>{t.answer}</p>
              {t.reply ? <p>人工回复 · {t.reply}</p> : <>
                <textarea aria-label="处理意见" placeholder="输入处理意见，发送后工单将关闭" value={draft[t.id] || ''} maxLength={1000}
                  onChange={e => setDraft({ ...draft, [t.id]: e.target.value })} />
                {t.ticket === 'open' && <button disabled={busy} onClick={() => send({action:'claim'},t.id)}>接单</button>}
                <button disabled={busy || !draft[t.id]?.trim()} onClick={() => send({action:'reply',reply:draft[t.id]},t.id)}>回复并关闭</button>
              </>}
            </article>)}
        </> : <>
          <article><b>你好，我是饭小助</b>
            <p>可以咨询平台规则，或在下方选一笔订单问我。请勿发送地址、密码或验证码。</p>
            {data.ai && <small>提问可能由第三方智能服务处理，请勿提供个人敏感信息。</small>}
          </article>
          {messages.map(m => <div key={m.id}>
            <div className="cs-question">{m.question}</div>
            <article>
              <small>{m.source} · {m.time}</small>
              {m.order && <b>订单 {m.order}</b>}
              <p>{m.answer}</p>
              {m.reply && <p className="cs-reply">人工回复 · {m.reply}</p>}
              <button aria-pressed={m.helpful === true} disabled={busy} onClick={() => send({action:'good'},m.id)}>有帮助</button>
              <button aria-pressed={m.helpful === false} disabled={busy} onClick={() => send({action:'bad'},m.id)}>未解决</button>
              {m.ticket ? <small>工单 #{m.id} · {states[m.ticket]}</small> :
                <button disabled={busy} onClick={() => send({action:'handoff'},m.id)}>转人工</button>}
            </article>
          </div>)}
          {busy && <p>处理中…</p>}
        </>}
      </section>
      {!admin && <footer>
        <nav>{prompts[role]?.map(p => <button key={p} disabled={busy} onClick={() => ask(p)}>{p}</button>)}</nav>
        <select aria-label="关联订单" value={orderId} onChange={e => setOrder(e.target.value)}>
          <option value="">关联订单（可选）</option>
          {data?.orders.map(o => <option value={o.id} key={o.id}>{o.label}</option>)}
        </select>
        <form onSubmit={e => {e.preventDefault(); ask(text.trim());}}>
          <input aria-label="咨询问题" value={text} maxLength={490} onChange={e => setText(e.target.value)} placeholder="输入问题或描述遇到的情况" />
          <button type="submit" disabled={!text.trim() || busy}>发送</button>
        </form>
        <button disabled={busy} onClick={() => ask('转人工：' + (text.trim() || '请协助处理我的问题'))}>联系人工客服</button>
      </footer>}
    </dialog>}
    </>
  );
}
