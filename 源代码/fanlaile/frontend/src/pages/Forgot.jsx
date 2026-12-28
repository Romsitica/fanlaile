import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Field, PageHead, SmsButton, useToast } from '../ui';

export default function Forgot() {
  const nav = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(1);
  const [phone, setPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const verify = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!/^1[3-9]\d{9}$/.test(phone)) return toast('请输入 11 位手机号', 'error');
    if (!/^\d{6}$/.test(smsCode)) return toast('请输入 6 位短信验证码', 'error');
    setBusy(true);
    try {
      await api.post('/auth/sms/verify', { phone, code: smsCode });
      toast('验证通过，请设置新密码', 'ok');
      setStep(2);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const reset = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < 6) return toast('密码至少 6 位', 'error');
    if (password !== confirmPassword) return toast('两次输入的密码不一致', 'error');
    setBusy(true);
    try {
      await api.post('/auth/password/reset', { phone, code: smsCode, password, confirmPassword });
      toast('密码已重置，请使用新密码登录', 'ok');
      nav('/login', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-page fl-page-narrow">
      <PageHead
        title="找回密码"
        sub={step === 1 ? '验证注册手机号后设置新密码' : '请为账号设置新的登录密码'}
        back="/login"
      />
      {step === 1 ? (
        <form className="fl-card fl-form" onSubmit={verify}>
          <Field label="手机号">
            <input className="fl-input" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="注册时的手机号" />
          </Field>
          <Field label="短信验证码">
            <div className="fl-row">
              <input className="fl-input" type="tel" inputMode="numeric" maxLength={6} value={smsCode} onChange={(e) => setSmsCode(e.target.value)} placeholder="6 位验证码" />
              <SmsButton phone={phone} purpose="reset" toast={toast} />
            </div>
          </Field>
          <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy}>
            {busy ? '校验中…' : '下一步'}
          </button>
          <div className="fl-links">
            <Link to="/login">← 返回登录</Link>
          </div>
        </form>
      ) : (
        <form className="fl-card fl-form" onSubmit={reset}>
          <Field label="新密码">
            <input className="fl-input" type="password" maxLength={64} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 6 位" />
          </Field>
          <Field label="确认新密码">
            <input className="fl-input" type="password" maxLength={64} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="再次输入新密码" />
          </Field>
          <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy}>
            {busy ? '提交中…' : '完成重置'}
          </button>
        </form>
      )}
    </div>
  );
}
