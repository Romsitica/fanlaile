import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { END_MAP } from '../ends';
import { Brand, Field, useToast } from '../ui';

export default function Login({ mode = 'user' }) {
  const nav = useNavigate();
  const toast = useToast();
  const { user, ready, login, logout } = useAuth();
  const meta = END_MAP[mode] || END_MAP.user;
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && user && user.role === meta.role) nav('/', { replace: true });
  }, [ready, user, meta, nav]);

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
        toast(`该账号不属于${meta.label}，请使用本端账号登录`, 'error');
        return;
      }
      toast('欢迎回来，' + (signed.nickname || signed.phone), 'ok');
      nav('/', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const wrongEnd = ready && user && user.role !== meta.role;

  return (
    <div className={'fl-page fl-page-narrow fl-login fl-login-' + meta.key}>
      <div className="fl-auth-brand">
        <Brand to="/" />
      </div>
      <div className={'fl-hero fl-hero-' + meta.key}>
        <span className="fl-badge">饭来了 · {meta.label}</span>
        <h1>{meta.label}登录</h1>
        <p>{meta.desc}</p>
      </div>

      {wrongEnd ? (
        <div className="fl-card">
          <div className="fl-list-head">
            <b>当前登录账号不属于{meta.label}</b>
            <span className="fl-tag fl-tag-muted">请重新登录</span>
          </div>
          <p className="fl-meta">
            {user.nickname} · {user.phone}，请退出当前账号后使用{meta.label}账号登录。
          </p>
          <div className="fl-actions" style={{ marginTop: 10 }}>
            <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => logout()}>
              退出当前账号
            </button>
            <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/">
              返回{meta.label}首页
            </Link>
          </div>
        </div>
      ) : null}

      <form className="fl-card fl-form" onSubmit={submit}>
        <Field label="手机号">
          <input
            className="fl-input"
            type="tel"
            inputMode="numeric"
            maxLength={11}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="请输入 11 位手机号"
          />
        </Field>
        <Field label="密码">
          <div className="fl-row">
            <input
              className="fl-input"
              type={showPwd ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
            />
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setShowPwd((v) => !v)}>
              {showPwd ? '隐藏' : '显示'}
            </button>
          </div>
        </Field>
        <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy}>
          {busy ? '登录中…' : `登录${meta.label}`}
        </button>
        <div className="fl-links">
          <Link to="/forgot">忘记密码</Link>
        </div>
      </form>

      <div className="fl-card">
        {meta.register ? (
          <>
            <p className="fl-muted">还没有{meta.label}账号？</p>
            <div className="fl-links">
              <Link to={meta.register}>{meta.registerLabel}</Link>
            </div>
          </>
        ) : (
          <p className="fl-muted">管理员账号由平台统一分配。</p>
        )}
      </div>
    </div>
  );
}
