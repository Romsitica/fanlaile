import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { END_MAP } from '../ends';
import { Brand, useToast } from '../ui';
import { Icon } from '../icons';
import { Scene, SCENES } from '../design/scenes';

// 登录完成仅回到本端已知的页面。各工作台再用自己的 TABS 校验栏目。
export function loginTarget(mode, state) {
  if (mode === 'user') {
    const path = state?.returnTo;
    if (typeof path === 'string' && /^\/(?:orders|(?:shops|checkout|review|pay)\/\d+)?(?:\?[^#]*)?$/.test(path)) return path;
  } else if (typeof state?.panel === 'string' && /^[a-z]+$/.test(state.panel)) {
    return '/#' + state.panel;
  }
  return '/';
}

export default function Login({ mode = 'user' }) {
  const nav = useNavigate();
  const { state } = useLocation();
  const toast = useToast();
  const { user, ready, login, logout } = useAuth();
  const meta = END_MAP[mode] || END_MAP.user;
  const scene = SCENES[meta.key];
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && user?.role === meta.role) nav(loginTarget(mode, state), { replace: true });
  }, [ready, user, mode, meta, nav, state]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!phone.trim() || !password) {
      toast('请输入手机号与密码', 'error');
      return;
    }
    setBusy(true);
    try {
      const signed = await login(phone.trim(), password);
      if (signed.role !== meta.role) {
        await logout();
        toast('该账号不属于' + meta.label + '，请使用本端账号登录', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const wrongEnd = ready && user && user.role !== meta.role;

  return (
    <main className="access">
      <div className="access-frame">
        <div className="access-visual">
          <div className="access-brand"><Brand /><span>{meta.label}</span></div>
          <div className="access-message">
            <h2>{scene.title}</h2>
            <p>{scene.line}</p>
          </div>
          <Scene role={meta.key} />
        </div>
        <section className="access-main">
          <Link to="/" className="access-back"><Icon name="arrowLeft" size={16} />返回首页</Link>
          <div className="access-intro">
            <h1>{meta.label}登录</h1>
            <p>欢迎回来，请使用{mode === 'admin' ? '管理员' : '手机'}账号登录</p>
          </div>
          {wrongEnd ? (
            <div className="access-mismatch">
              <Icon name="alert" size={28} />
              <h2>当前账号不属于{meta.label}</h2>
              <p>请先退出 {user.nickname || '当前账号'}，再使用{meta.label}账号登录。</p>
              <button type="button" className="fl-btn fl-btn-primary" onClick={() => logout()}>退出当前账号</button>
            </div>
          ) : (
            <form className="access-form" onSubmit={submit}>
              <label htmlFor="access-phone">手机号</label>
              <div>
                <Icon name="phone" size={19} />
                <input type="tel" id="access-phone" autoComplete="username" inputMode="numeric" maxLength={11}
                  value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="请输入 11 位手机号" />
              </div>
              <label htmlFor="access-password">密码</label>
              <div>
                <Icon name="lock" size={19} />
                <input type={showPwd ? 'text' : 'password'} id="access-password" autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入登录密码" />
                <button type="button" className="icon-button" aria-label={showPwd ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPwd} onClick={() => setShowPwd((v) => !v)}>
                  <Icon name={showPwd ? 'hide' : 'eye'} size={20} />
                </button>
              </div>
              <Link className="access-forgot" to="/forgot">忘记密码？</Link>
              <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy || !ready}>
                {busy ? '登录中…' : '登录'}<Icon name="arrow" size={18} />
              </button>
            </form>
          )}
          <footer>
            {meta.register ? (
              <>还没有账号？<Link to={meta.register} state={state}>{meta.registerLabel}</Link></>
            ) : <><Icon name="shield" size={16} />管理员账号由平台统一分配</>}
          </footer>
        </section>
      </div>
    </main>
  );
}
