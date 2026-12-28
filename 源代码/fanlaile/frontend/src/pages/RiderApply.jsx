import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken } from '../api';
import { useAuth } from '../auth';
import { CaptchaRow, Field, PageHead, SmsButton, useCaptcha, useToast } from '../ui';

const VEHICLES = ['电动车', '摩托车', '自行车'];

export default function RiderApply() {
  const nav = useNavigate();
  const toast = useToast();
  const { refresh } = useAuth();
  const captcha = useCaptcha();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    phone: '',
    realName: '',
    vehicleType: VEHICLES[0],
    password: '',
    confirmPassword: '',
    smsCode: '',
  });

  useEffect(() => {
    captcha.reload();
  }, [captcha.reload]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const f = form;
    if (!/^1[3-9]\d{9}$/.test(f.phone)) return toast('请输入 11 位手机号', 'error');
    if (!/^[\u4e00-\u9fa5A-Za-z·]{2,20}$/.test(f.realName.trim())) return toast('请输入 2-20 位真实姓名', 'error');
    if (f.password.length < 6) return toast('密码至少 6 位', 'error');
    if (f.password !== f.confirmPassword) return toast('两次输入的密码不一致', 'error');
    if (!/^\d{6}$/.test(f.smsCode)) return toast('请输入 6 位短信验证码', 'error');
    if (!/^[A-Za-z]{4}$/.test(captcha.code)) return toast('请输入 4 位图形验证码', 'error');
    setBusy(true);
    try {
      const res = await api.post('/rider/apply', {
        phone: f.phone,
        realName: f.realName.trim(),
        vehicleType: f.vehicleType,
        password: f.password,
        confirmPassword: f.confirmPassword,
        smsCode: f.smsCode,
        captchaId: captcha.captchaId,
        captchaCode: captcha.code,
      });
      setToken(res.token);
      await refresh();
      toast('骑手申请已提交，等待平台审核', 'ok');
      nav('/', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
      captcha.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-page fl-page-narrow">
      <PageHead title="骑手申请" sub="填写真实姓名并通过手机号短信验证，提交后由平台管理员审核" back="/login" />
      <form className="fl-card fl-form" onSubmit={submit}>
        <Field label="手机号">
          <input className="fl-input" type="tel" inputMode="numeric" maxLength={11} value={form.phone} onChange={set('phone')} placeholder="11 位手机号，用于登录" />
        </Field>
        <Field label="真实姓名" hint="用于实名认证与配送核对，无需填写身份证号">
          <input className="fl-input" maxLength={20} value={form.realName} onChange={set('realName')} placeholder="请输入 2-20 位真实姓名" />
        </Field>
        <Field label="交通工具">
          <select className="fl-input" value={form.vehicleType} onChange={set('vehicleType')}>
            {VEHICLES.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="登录密码">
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
          {busy ? '提交中…' : '提交骑手申请'}
        </button>
        <div className="fl-links">
          <Link to="/login">已有账号？去登录</Link>
        </div>
      </form>
    </div>
  );
}
