import { useEffect, useState } from 'react';
import { loginTarget } from './Login';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, setToken } from '../api';
import { useAuth } from '../auth';
import { CaptchaRow, Field, PageHead, SmsButton, useCaptcha, useToast } from '../ui';

export default function Register() {
  const nav = useNavigate();
  const { state } = useLocation();
  const toast = useToast();
  const { refresh } = useAuth();
  const captcha = useCaptcha();
  const [form, setForm] = useState({
    phone: '',
    realName: '',
    password: '',
    confirmPassword: '',
    smsCode: '',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    captcha.reload();
  }, [captcha.reload]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const { phone, realName, password, confirmPassword, smsCode } = form;
    if (!/^1[3-9]\d{9}$/.test(phone)) return toast('请输入 11 位手机号', 'error');
    if (!/^[\u4e00-\u9fa5A-Za-z·]{2,20}$/.test(realName.trim())) return toast('请输入 2-20 位真实姓名', 'error');
    if (password.length < 6) return toast('密码至少 6 位', 'error');
    if (password !== confirmPassword) return toast('两次输入的密码不一致', 'error');
    if (!/^\d{6}$/.test(smsCode)) return toast('请输入 6 位短信验证码', 'error');
    if (!/^[A-Za-z]{4}$/.test(captcha.code)) return toast('请输入 4 位图形验证码', 'error');
    setBusy(true);
    try {
      const res = await api.post('/auth/register', {
        phone,
        realName: realName.trim(),
        password,
        confirmPassword,
        smsCode,
        captchaId: captcha.captchaId,
        captchaCode: captcha.code,
      });
      setToken(res.token);
      await refresh();
      toast('注册成功，欢迎使用饭来了', 'ok');
      nav(loginTarget('user', state), { replace: true });
    } catch (err) {
      toast(err.message, 'error');
      captcha.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-page fl-page-narrow">
      <PageHead title="食客实名注册" sub="填写真实姓名并通过手机号短信验证，注册后即可点餐" back="/login" />
      <form className="fl-card fl-form" onSubmit={submit}>
        <Field label="手机号">
          <input className="fl-input" type="tel" inputMode="numeric" maxLength={11} value={form.phone} onChange={set('phone')} placeholder="11 位手机号" />
        </Field>
        <Field label="真实姓名" hint="用于实名认证与取餐核对，无需填写身份证号">
          <input className="fl-input" maxLength={20} value={form.realName} onChange={set('realName')} placeholder="请输入 2-20 位真实姓名" />
        </Field>
        <Field label="密码">
          <input className="fl-input" type="password" maxLength={64} value={form.password} onChange={set('password')} placeholder="至少 6 位" />
        </Field>
        <Field label="确认密码">
          <input className="fl-input" type="password" maxLength={64} value={form.confirmPassword} onChange={set('confirmPassword')} placeholder="再次输入密码" />
        </Field>
        <Field label="短信验证码">
          <div className="fl-row">
            <input className="fl-input" type="tel" inputMode="numeric" maxLength={6} value={form.smsCode} onChange={set('smsCode')} placeholder="6 位验证码" />
            <SmsButton phone={form.phone} purpose="register" toast={toast} />
          </div>
        </Field>
        <Field label="图形验证码">
          <CaptchaRow captcha={captcha} />
        </Field>
        <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy}>
          {busy ? '提交中…' : '注册并登录'}
        </button>
        <div className="fl-links">
          <Link to="/login" state={state}>已有账号？去登录</Link>
        </div>
      </form>
    </div>
  );
}
