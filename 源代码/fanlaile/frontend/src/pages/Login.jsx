import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { homeFor, useAuth } from '../auth';
import { END_MAP, ENDS, ROLE_LABEL } from '../ends';
import { Field, useToast } from '../ui';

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
        toast(`该账号属于${ROLE_LABEL[signed.role] || signed.role}，请从对应子区登录`, 'error');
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
      <div className={'fl-hero fl-hero-' + meta.key}>
        <span className="fl-badge">饭来了 · {meta.label}</span>
        <h1>{meta.label}登录</h1>
        <p>{meta.desc}</p>
      </div>

      {wrongEnd ? (
        <div className="fl-card">
          <div className="fl-list-head">
            <b>当前已登录其他端账号</b>
            <span className="fl-tag fl-tag-muted">{ROLE_LABEL[user.role] || user.roleText}</span>
          </div>
          <p className="fl-meta">
            {user.nickname} · {user.phone}，无法进入{meta.label}。可直接进入对应端，或退出后重新登录。
          </p>
          <div className="fl-actions" style={{ marginTop: 10 }}>
            <a className="fl-btn fl-btn-primary fl-btn-sm" href={homeFor(user)}>
              进入我的端
            </a>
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
        <p className="fl-muted" style={{ marginTop: 10 }}>
          其他端入口：
        </p>
        <div className="fl-links">
          {ENDS.filter((end) => end.key !== meta.key).map((end) => (
            <a key={end.key} href={end.base}>
              {end.label}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
