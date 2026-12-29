import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { homeFor, useAuth } from './auth';
import { END_MAP } from './ends';
import { SCENES, Scene } from './design/scenes';
import Support from './Support';
import { ActionProvider } from './design/ActionDialog';
import { Icon } from './icons';

/* ---------------------------------------------------------------- Toast */
const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  const push = useCallback((message, type = 'info') => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list, { id, message, type }]);
    setTimeout(() => {
      setItems((list) => list.filter((item) => item.id !== id));
    }, 3200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      <ActionProvider>{children}</ActionProvider>
      <div className="fl-toasts" role="status" aria-live="polite">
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
        <div className="account-back">
          <Brand />
          <Link className="fl-back" to={back}><Icon name="arrowLeft" size={16} />返回登录</Link>
        </div>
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
        <div className="fl-apptop-right"><Support />{right}</div>
      </div>
    </header>
  );
}

const CUSTOMER_LINKS = [
  { key: 'home', path: '/', icon: 'home', title: '首页' },
  { key: 'saved', path: '/?view=saved', icon: 'heart', title: '我的收藏' },
  { key: 'orders', path: '/orders', icon: 'clipboard', title: '我的订单' },
];

function CustomerLinks({ active }) {
  return CUSTOMER_LINKS.map(({ key, path, icon, title }) => (
    <Link key={key} className={'fl-toplink' + (active === key ? ' is-active' : '')}
      to={path} aria-current={active === key ? 'page' : undefined}>
      <Icon name={icon} size={18} />
      {title}
    </Link>
  ));
}

export function UserTop({ active = '' }) {
  const nav = useNavigate();
  const { user, ready, logout } = useAuth();
  const { pathname, search } = useLocation();
  const mainPage = pathname === '/' || pathname === '/orders';
  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  return (
    <>
      <AppTop right={
        ready && user ? (
          <>
            {user.role === 'customer' ? (
              <span className="fl-user-chip">
                <span className="fl-avatar">{(user.nickname || user.phone || '客').slice(0, 1)}</span>
                {user.nickname}
              </span>
            ) : (
              <a className="fl-btn fl-btn-primary fl-btn-sm" href={homeFor(user)}>进入工作台</a>
            )}
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
              <Icon name="exit" size={16} />退出
            </button>
          </>
        ) : (
          <>
            <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/login" state={{ returnTo: pathname + search }}>登录</Link>
            <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/register">注册</Link>
          </>
        )
      }>
        <CustomerLinks active={active} />
      </AppTop>
      {mainPage && (
        <nav className="customer-dock" aria-label="底部导航">
          <CustomerLinks active={active} />
        </nav>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- 端首页（未登录也可先浏览，使用功能时再检测登录） */
export function EndLanding({ endKey, features = [], tabs = [] }) {
  const meta = END_MAP[endKey];
  const scene = SCENES[endKey];
  if (!meta || !scene) return null;

  return (
    <div className="portal">
      <AppTop role={meta.label} right={
        <>
          {meta.register && <Link className="fl-btn fl-btn-ghost fl-btn-sm" to={meta.register}>{meta.registerLabel}</Link>}
          <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/login">登录</Link>
        </>
      } />
      <main>
        <section className="portal-hero">
          <div className="portal-pitch">
            <span className="portal-tag"><Icon name={scene.icon} size={17} />饭来了 · {meta.label}</span>
            <h1>{scene.title}</h1>
            <p>{scene.line}</p>
            <div className="portal-actions">
              <Link className="fl-btn fl-btn-primary" to="/login">{scene.action}<Icon name="arrow" size={18} /></Link>
              {meta.register && <Link className="fl-btn fl-btn-ghost" to={meta.register}>{meta.registerLabel}</Link>}
            </div>
          </div>
          <Scene role={meta.key} />
        </section>
        {features.length > 0 && (
          <section className="portal-tools">
            <header>
              <h2>{endKey === 'rider' ? '配送服务' : '常用功能'}</h2>
              <span><Icon name="lock" size={14} />登录后使用</span>
            </header>
            <div>
              {features.map((feature) => {
                const panel = feature.panel || tabs.find(([, title]) => title === feature.title)?.[0];
                return (
                  <Link key={feature.title} to="/login" state={{ panel }} className="portal-tool">
                    <span><Icon name={feature.icon} size={22} /></span>
                    <section><h3>{feature.title}</h3><p>{feature.desc}</p></section>
                    <Icon name="chevronRight" size={17} />
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

/* ---------------------------------------------------------------- 路由守卫 */
export function RequireRole({ roles, children }) {
  const { pathname, search } = useLocation();
  const { user, ready } = useAuth();
  if (!ready) {
    return <div className="fl-loading">正在加载…</div>;
  }
  if (!user) {
    return <Navigate to="/login" state={{ returnTo: pathname + search }} replace />;
  }
  if (roles && !roles.includes(user.role)) {
    // 账号属于其他端：整页跳转到对应子区
    window.location.replace(homeFor(user));
    return <div className="fl-loading">正在前往对应端…</div>;
  }
  return children;
}
