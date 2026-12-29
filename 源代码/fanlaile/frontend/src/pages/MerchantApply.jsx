import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken, uploadFile } from '../api';
import { useAuth } from '../auth';
import { CaptchaRow, Field, PageHead, SmsButton, useCaptcha, useToast } from '../ui';

const CATEGORIES = ['中式快餐', '盖浇饭', '面食粉面', '炸鸡汉堡', '饮品甜品', '烧烤夜宵', '轻食沙拉'];

export default function MerchantApply() {
  const nav = useNavigate();
  const toast = useToast();
  const { refresh } = useAuth();
  const captcha = useCaptcha();
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    phone: '',
    password: '',
    confirmPassword: '',
    smsCode: '',
    realName: '',
    name: '',
    category: CATEGORIES[0],
    address: '',
    storePhone: '',
    businessHours: '09:00-21:00',
    licenseNo: '',
    description: '',
  });
  const [licenseImage, setLicenseImage] = useState('');

  useEffect(() => {
    captcha.reload();
  }, [captcha.reload]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const uploadLicense = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadFile(file);
      setLicenseImage(url);
      toast('许可证照片已上传', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy || uploading) return;
    const f = form;
    if (!/^1[3-9]\d{9}$/.test(f.phone)) return toast('请输入 11 位登录手机号', 'error');
    if (f.password.length < 6) return toast('密码至少 6 位', 'error');
    if (f.password !== f.confirmPassword) return toast('两次输入的密码不一致', 'error');
    if (!/^\d{6}$/.test(f.smsCode)) return toast('请输入 6 位短信验证码', 'error');
    if (!/^[A-Za-z]{4}$/.test(captcha.code)) return toast('请输入 4 位图形验证码', 'error');
    if (f.name.trim().length < 2) return toast('请输入饭店名称', 'error');
    if (!f.realName.trim()) return toast('请输入联系人姓名', 'error');
    if (!f.address.trim()) return toast('请输入门店地址', 'error');
    if (!f.storePhone.trim()) return toast('请输入门店电话', 'error');
    if (!f.licenseNo.trim()) return toast('请输入食品经营许可证号', 'error');
    setBusy(true);
    try {
      const res = await api.post('/merchant/apply', {
        phone: f.phone,
        password: f.password,
        confirmPassword: f.confirmPassword,
        smsCode: f.smsCode,
        captchaId: captcha.captchaId,
        captchaCode: captcha.code,
        realName: f.realName.trim(),
        name: f.name.trim(),
        category: f.category,
        address: f.address.trim(),
        storePhone: f.storePhone.trim(),
        businessHours: f.businessHours.trim(),
        licenseNo: f.licenseNo.trim(),
        description: f.description.trim(),
        licenseImage,
      });
      setToken(res.token);
      await refresh();
      toast('入驻申请已提交，等待平台审核', 'ok');
      nav('/', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
      captcha.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fl-page">
      <PageHead title="饭店入驻" sub="提交资质后由平台管理员审核，通过后即可开店经营" back="/login" />
      <form className="fl-card fl-form" onSubmit={submit}>
        <h3 className="fl-sub-title">登录账号</h3>
        <Field label="登录手机号">
          <input className="fl-input" type="tel" inputMode="numeric" maxLength={11} value={form.phone} onChange={set('phone')} placeholder="11 位手机号，用于登录" />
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

        <h3 className="fl-sub-title">门店与资质</h3>
        <Field label="饭店名称">
          <input className="fl-input" maxLength={64} value={form.name} onChange={set('name')} placeholder="如：老街砂锅饭" />
        </Field>
        <Field label="经营品类">
          <select className="fl-input" value={form.category} onChange={set('category')}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="联系人姓名">
          <input className="fl-input" maxLength={32} value={form.realName} onChange={set('realName')} placeholder="店主或店长姓名" />
        </Field>
        <Field label="门店地址">
          <input className="fl-input" maxLength={200} value={form.address} onChange={set('address')} placeholder="详细到门牌号" />
        </Field>
        <Field label="门店电话">
          <input className="fl-input" maxLength={20} value={form.storePhone} onChange={set('storePhone')} placeholder="顾客联系门店的电话" />
        </Field>
        <Field label="营业时间">
          <input className="fl-input" maxLength={64} value={form.businessHours} onChange={set('businessHours')} placeholder="如 09:00-21:00" />
        </Field>
        <Field label="食品经营许可证号">
          <input className="fl-input" maxLength={64} value={form.licenseNo} onChange={set('licenseNo')} placeholder="许可证编号" />
        </Field>
        <Field label="许可证照片" hint={licenseImage ? '已上传：' + licenseImage : '选填，支持 jpg/png，不超过 5MB'}>
          <input type="file" accept="image/*" onChange={uploadLicense} disabled={uploading || busy} />
        </Field>
        <Field label="门店简介">
          <textarea className="fl-input fl-textarea" maxLength={255} rows={3} value={form.description} onChange={set('description')} placeholder="选填，招牌菜、特色等" />
        </Field>

        <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={busy || uploading}>
          {busy ? '提交中…' : '提交入驻申请'}
        </button>
        <div className="fl-links">
          <Link to="/login">已有账号？去登录</Link>
        </div>
      </form>
    </div>
  );
}
