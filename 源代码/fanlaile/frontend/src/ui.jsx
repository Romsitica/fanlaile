import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { api } from './api';
import { homeFor, useAuth } from './auth';
import { END_MAP } from './ends';
import Support from './Support';
import { Icon } from './icons';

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
      <Support />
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

/* ---------------------------------------------------------------- 品牌与四端顶栏 */
export function Brand({ to = '/' }) {
  return (
    <Link className="fl-brand" to={to} aria-label="饭来了">
      <svg viewBox="0 0 52 50" width="40" aria-hidden="true">
        <rect x="1" y="1" width="49" height="48" rx="15" fill="#ff591d" />
        <g fill="white">
          <path d="M9 25h34q-1 12-13 14v2H20v-2Q10 36 9 25Z" />
          <path d="M11 22q1-7 7-8 4-7 11-3 5-2 8 4 4 1 5 7Z" />
        </g>
        <path d="M20 29q5 6 11 0" stroke="#ff591d" fill="none" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M33 20 46 9M28 19l12-13" stroke="#2d2421" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <strong>饭来了</strong>
    </Link>
  );
}

export function AppTop({ role, children, right }) {
  return (
    <header className="fl-apptop">
      <div className="fl-apptop-inner">
        <Brand to="/" />
        {role ? <span className="fl-apptop-role">{role}</span> : null}
        {children ? <nav className="fl-apptop-nav">{children}</nav> : null}
        <div className="fl-apptop-right">{right}</div>
      </div>
    </header>
  );
}

/* 用户端统一顶栏：品牌 + 首页/我的订单 + 账号区 */
export function UserTop({ active = '' }) {
  const nav = useNavigate();
  const { user, ready, logout } = useAuth();

  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  return (
    <AppTop
      role="用户端"
      right={
        ready && user ? (
          <>
            {user.role === 'customer' ? (
              <span className="fl-user-chip">
                <span className="fl-avatar">{(user.nickname || user.phone || '客').slice(0, 1)}</span>
                {user.nickname}
              </span>
            ) : (
              <button
                type="button"
                className="fl-btn fl-btn-primary fl-btn-sm"
                onClick={() => {
                  window.location.href = homeFor(user);
                }}
              >
                进入工作台
              </button>
            )}
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
              退出
            </button>
          </>
        ) : (
          <>
            <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/login">
              登录
            </Link>
            <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/register">
              注册
            </Link>
          </>
        )
      }
    >
      <Link className={'fl-toplink' + (active === 'home' ? ' is-active' : '')} to="/">
        <Icon name="home" size={17} />
        首页
      </Link>
      <Link className={'fl-toplink' + (active === 'orders' ? ' is-active' : '')} to="/orders">
        <Icon name="clipboard" size={17} />
        我的订单
      </Link>
    </AppTop>
  );
}

/* ---------------------------------------------------------------- 端首页（未登录也可先浏览，使用功能时再检测登录） */
const LANDING_TITLES = {
  merchant: '轻松经营你的外卖门店',
  rider: '接单配送，路线清晰',
  admin: '平台运营与管理中心',
};

export function EndLanding({ endKey, features = [] }) {
  const nav = useNavigate();
  const meta = END_MAP[endKey];
  if (!meta) return null;

  return (
    <div className={'fl-shell fl-landing fl-landing-' + meta.key}>
      <AppTop
        role={meta.label}
        right={
          <>
            {meta.register ? (
              <Link className="fl-btn fl-btn-ghost fl-btn-sm" to={meta.register}>
                {meta.registerLabel}
              </Link>
            ) : null}
            <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/login">
              登录{meta.label}
            </Link>
          </>
        }
      />
      <div className="fl-page fl-landing-page">
        <section className={'fl-hero fl-hero-' + meta.key + ' fl-landing-hero'}>
          <span className="fl-badge">饭来了 · {meta.label}</span>
          <h1>{LANDING_TITLES[meta.key] || meta.label}</h1>
          <p>{meta.desc}</p>
          <div className="fl-actions fl-landing-actions">
            <Link className="fl-btn fl-btn-lg fl-landing-primary" to="/login">
              登录{meta.label}
            </Link>
            {meta.register ? (
              <Link className="fl-btn fl-btn-lg fl-landing-ghost" to={meta.register}>
                {meta.registerLabel}
              </Link>
            ) : null}
          </div>
          <p className="fl-landing-tip">可先浏览了解各项功能，点击任意功能时再校验登录。</p>
        </section>

        {features.length ? (
          <section className="fl-landing-section">
            <div className="fl-list-title">
              <h2>
                工作台功能 <em>共 {features.length} 项</em>
              </h2>
            </div>
            <div className="fl-landing-grid">
              {features.map((f) => (
                <button key={f.title} type="button" className="fl-landing-card" onClick={() => nav('/login')}>
                  <span className="fl-landing-icon">
                    <Icon name={f.icon} size={22} />
                  </span>
                  <b>{f.title}</b>
                  <p>{f.desc}</p>
                  <em>
                    使用需登录 <Icon name="chevronRight" size={13} />
                  </em>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <footer className="fl-footer">
          <span>饭来了 · {meta.label}</span>
        </footer>
      </div>
    </div>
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
