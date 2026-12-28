import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from './api';
import { homeFor, useAuth } from './auth';

/* ---------------------------------------------------------------- Toast */
const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, type = 'info') => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list, { id, message, type }]);
    setTimeout(() => {
      setItems((list) => list.filter((item) => item.id !== id));
    }, 3200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="fl-toasts">
        {items.map((item) => (
          <div key={item.id} className={'fl-toast fl-toast-' + item.type}>
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/* ---------------------------------------------------------------- 表单件 */
export function Field({ label, hint, children }) {
  return (
    <label className="fl-field">
      <span className="fl-label">{label}</span>
      {children}
      {hint ? <span className="fl-hint">{hint}</span> : null}
    </label>
  );
}

export function PageHead({ title, sub, back }) {
  return (
    <div className="fl-head">
      {back ? (
        <a className="fl-back" href={back}>
          ← 返回
        </a>
      ) : null}
      <h1>{title}</h1>
      {sub ? <p>{sub}</p> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- 图形验证码 */
export function useCaptcha() {
  const [id, setId] = useState('');
  const [image, setImage] = useState('');
  const [code, setCode] = useState('');

  const reload = useCallback(async () => {
    try {
      const res = await api.get('/auth/captcha');
      setId(res.captchaId);
      setImage(res.image);
      setCode('');
    } catch (e) {
      /* 由页面提示 */
    }
  }, []);

  return { captchaId: id, image, code, setCode, reload };
}

export function CaptchaRow({ captcha }) {
  return (
    <div className="fl-row">
      <input
        className="fl-input"
        maxLength={4}
        placeholder="4 位图形码"
        value={captcha.code}
        onChange={(e) => captcha.setCode(e.target.value)}
      />
      {captcha.image ? (
        <img
          className="fl-captcha"
          src={'data:image/png;base64,' + captcha.image}
          alt="图形验证码"
          title="点击刷新"
          onClick={captcha.reload}
        />
      ) : (
        <button type="button" className="fl-captcha fl-captcha-empty" onClick={captcha.reload}>
          点击获取
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- 短信按钮 */
export function SmsButton({ phone, purpose, toast }) {
  const [left, setLeft] = useState(0);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setLeft((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);

  const send = async () => {
    if (sending || left > 0) return;
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      toast('请输入 11 位手机号', 'error');
      return;
    }
    setSending(true);
    try {
      const res = await api.post('/auth/sms/send', { phone, purpose });
      setLeft(res.retryAfter || 60);
      toast('验证码已发送', 'ok');
      if (res.debugCode) toast('测试验证码：' + res.debugCode, 'info');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={send} disabled={sending || left > 0}>
      {left > 0 ? left + 's' : sending ? '发送中…' : '获取验证码'}
    </button>
  );
}

/* ---------------------------------------------------------------- 趋势柱图 */
export function BarTrend({ data, valueKey, format, hint }) {
  const list = data || [];
  if (!list.length) return <p className="fl-muted">暂无趋势数据</p>;
  const valueOf = (d) => Number(d[valueKey]) || 0;
  const max = Math.max(1, ...list.map(valueOf));
  const peak = list.reduce((a, b) => (valueOf(b) > valueOf(a) ? b : a), list[0]);
  const mid = list[Math.floor(list.length / 2)];
  return (
    <div className="fl-trend">
      <div className="fl-trend-bars">
        {list.map((d) => {
          const value = valueOf(d);
          const height = Math.max(value > 0 ? 4 : 1, Math.round((value / max) * 100));
          const text = (format || ((v) => String(v)))(value);
          return (
            <div key={d.date} className="fl-trend-item" title={`${d.date}：${text}`}>
              <div className={'fl-trend-bar' + (value > 0 ? '' : ' is-zero') + (d === peak && value > 0 ? ' is-peak' : '')} style={{ height: height + '%' }} />
            </div>
          );
        })}
      </div>
      <div className="fl-trend-axis">
        <span>{list[0].date.slice(5)}</span>
        {list.length > 2 ? <span>{mid.date.slice(5)}</span> : null}
        <span>{list[list.length - 1].date.slice(5)}</span>
      </div>
      {hint ? <p className="fl-meta">{hint}</p> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- 路由守卫 */
export function RequireRole({ roles, children }) {
  const { user, ready } = useAuth();
  if (!ready) {
    return <div className="fl-loading">正在加载…</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (roles && !roles.includes(user.role)) {
    // 账号属于其他端：整页跳转到对应子区
    window.location.replace(homeFor(user));
    return <div className="fl-loading">正在前往对应端…</div>;
  }
  return children;
}
