import SupportSettings from './SupportSettings';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, uploadFile } from '../api';
import MapView from '../components/MapView';
import { homeFor, useAuth } from '../auth';
import { Icon } from '../icons';
import { AppTop, EndLanding, useToast, BarTrend } from '../ui';
import { centsToYuan, fmtMoney, yuanToCents } from '../utils';

const ROLE_OPTIONS = [
  ['', '全部角色'],
  ['customer', '食客'],
  ['merchant', '饭店'],
  ['rider', '骑手'],
  ['admin', '管理员'],
];

const REST_STATUS = [
  ['pending', '待审核'],
  ['approved', '已认证'],
  ['rejected', '已驳回'],
  ['disabled', '已停用'],
  ['', '全部'],
];

/* ---------------------------------------------------------------- 账号管理 */
function UsersPanel({ toast }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState({ role: '', status: '', keyword: '' });
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (query.role) params.set('role', query.role);
    if (query.status) params.set('status', query.status);
    if (query.keyword) params.set('keyword', query.keyword);
    api
      .get('/admin/users?' + params.toString())
      .then((res) => {
        if (alive) setList(res.users || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [query, toast]);

  const toggle = async (user) => {
    try {
      await api.post('/admin/users/' + user.id + '/status', { active: !user.active });
      toast(user.active ? '已停用该账号' : '已启用该账号', 'ok');
      setQuery((q) => ({ ...q }));
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">账号管理</h2>
      <div className="fl-toolbar">
        <select
          className="fl-input"
          value={query.role}
          onChange={(e) => setQuery((q) => ({ ...q, role: e.target.value }))}
        >
          {ROLE_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="fl-input"
          value={query.status}
          onChange={(e) => setQuery((q) => ({ ...q, status: e.target.value }))}
        >
          <option value="">全部状态</option>
          <option value="active">已启用</option>
          <option value="disabled">已停用</option>
        </select>
        <input
          className="fl-input"
          placeholder="手机号 / 姓名 / 昵称"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <button
          type="button"
          className="fl-btn fl-btn-primary fl-btn-sm"
          onClick={() => setQuery((q) => ({ ...q, keyword: keyword.trim() }))}
        >
          查询
        </button>
      </div>

      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : (
        <div className="fl-table-wrap">
          <table className="fl-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>角色</th>
                <th>手机号</th>
                <th>姓名 / 昵称</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td>{u.id}</td>
                  <td>{u.roleText}</td>
                  <td>{u.phone}</td>
                  <td>{u.realName || u.nickname}</td>
                  <td>
                    <span className={'fl-tag ' + (u.active ? 'fl-tag-ok' : 'fl-tag-muted')}>
                      {u.active ? '正常' : '已停用'}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggle(u)}>
                      {u.active ? '停用' : '启用'}
                    </button>
                  </td>
                </tr>
              ))}
              {!list.length ? (
                <tr>
                  <td colSpan={6} className="fl-muted">
                    暂无账号
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 饭店审核 */
function MerchantsPanel({ toast }) {
  const [status, setStatus] = useState('pending');
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = status ? '?status=' + status : '';
    api
      .get('/admin/merchants' + params)
      .then((res) => {
        if (alive) setList(res.restaurants || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [status, tick, toast]);

  const review = async (item, action) => {
    let reason = '';
    if (action === 'reject') {
      const input = window.prompt('请输入驳回原因');
      if (input === null) return;
      reason = input.trim();
      if (!reason) {
        toast('驳回需要填写原因', 'error');
        return;
      }
    }
    try {
      await api.post('/admin/merchants/' + item.id + '/review', { action, reason });
      toast(action === 'approve' ? '已通过认证' : '已驳回', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">饭店认证审核</h2>
      <div className="fl-tabs">
        {REST_STATUS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={'fl-chip' + (status === value ? ' is-active' : '')}
            onClick={() => setStatus(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !list.length ? (
        <p className="fl-muted">该状态下没有饭店。</p>
      ) : (
        list.map((item) => (
          <div key={item.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>{item.name}</b>
              <span className={'fl-tag fl-tag-' + item.status}>{item.statusText}</span>
            </div>
            <p className="fl-meta">
              {item.category} · {item.address}
            </p>
            <p className="fl-meta">
              联系人 {item.ownerName}（{item.ownerPhone}） · 门店电话 {item.phone}
            </p>
            <p className="fl-meta">
              许可证号 {item.licenseNo} · 营业时间 {item.businessHours || '—'}
            </p>
            {item.description ? <p className="fl-meta">简介：{item.description}</p> : null}
            {item.rejectReason ? <p className="fl-meta fl-danger">驳回原因：{item.rejectReason}</p> : null}
            {item.licenseImage ? (
              <p className="fl-meta">
                许可证照片：
                <a href={item.licenseImage} target="_blank" rel="noreferrer">
                  查看图片
                </a>
              </p>
            ) : null}
            <div className="fl-actions">
              {item.status !== 'approved' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => review(item, 'approve')}>
                  通过认证
                </button>
              ) : null}
              {item.status !== 'rejected' ? (
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => review(item, 'reject')}>
                  驳回
                </button>
              ) : null}
              {item.status === 'approved' ? (
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => review(item, 'disable')}>
                  停用
                </button>
              ) : null}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 骑手审核 */
function RidersPanel({ toast }) {
  const [status, setStatus] = useState('pending');
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = status ? '?status=' + status : '';
    api
      .get('/admin/riders' + params)
      .then((res) => {
        if (alive) setList(res.riders || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [status, tick, toast]);

  const review = async (item, action) => {
    let reason = '';
    if (action === 'reject') {
      const input = window.prompt('请输入驳回原因');
      if (input === null) return;
      reason = input.trim();
      if (!reason) {
        toast('驳回需要填写原因', 'error');
        return;
      }
    }
    try {
      await api.post('/admin/riders/' + item.id + '/review', { action, reason });
      toast(action === 'approve' ? '已通过审核' : '已驳回', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">骑手申请审核</h2>
      <div className="fl-tabs">
        {REST_STATUS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={'fl-chip' + (status === value ? ' is-active' : '')}
            onClick={() => setStatus(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !list.length ? (
        <p className="fl-muted">该状态下没有骑手申请。</p>
      ) : (
        list.map((item) => (
          <div key={item.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>{item.realName}</b>
              <span className={'fl-tag fl-tag-' + item.status}>{item.statusText}</span>
            </div>
            <p className="fl-meta">
              手机号 {item.phone} · 交通工具 {item.vehicleType}
            </p>
            {item.rejectReason ? <p className="fl-meta fl-danger">驳回原因：{item.rejectReason}</p> : null}
            <div className="fl-actions">
              {item.status !== 'approved' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => review(item, 'approve')}>
                  通过审核
                </button>
              ) : null}
              {item.status !== 'rejected' ? (
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => review(item, 'reject')}>
                  驳回
                </button>
              ) : null}
              {item.status === 'approved' ? (
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => review(item, 'disable')}>
                  停用
                </button>
              ) : null}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 平台设置 */
function SettingsPanel({ toast }) {
  const [config, setConfig] = useState(null);
  const [rate, setRate] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get('/admin/settings')
      .then((res) => {
        setConfig(res.config);
        setRate(String(res.config.commissionRate));
        setPhone(res.config.servicePhone || '');
      })
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post('/admin/settings', { commissionRate: rate, servicePhone: phone });
      setConfig(res.config);
      toast('平台配置已保存', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">平台设置</h2>
      {!config ? (
        <p className="fl-muted">加载中…</p>
      ) : (
        <form className="fl-form fl-form-narrow" onSubmit={save}>
          <label className="fl-field">
            <span className="fl-label">平台抽成比例（%，0-50）</span>
            <input
              className="fl-input"
              type="number"
              min="0"
              max="50"
              step="0.1"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            <span className="fl-hint">按订单金额抽取平台佣金，用于平台营收统计</span>
          </label>
          <label className="fl-field">
            <span className="fl-label">平台客服电话</span>
            <input
              className="fl-input"
              maxLength={32}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="如 400-000-0000"
            />
          </label>
          <button className="fl-btn fl-btn-primary" type="submit" disabled={saving}>
            {saving ? '保存中…' : '保存配置'}
          </button>
          {config.updatedAt ? <p className="fl-hint">最后更新：{config.updatedAt}</p> : null}
        </form>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 在线收款记录（系统自动到账） */
function PaymentsPanel({ toast }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/admin/orders?payStatus=paid')
      .then((res) => {
        if (!alive) return;
        const paidOnline = (res.orders || []).filter((o) => o.payMethod !== 'cash');
        setList(paidOnline.slice(0, 30));
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">在线收款记录（系统自动到账）</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          刷新
        </button>
      </div>
      <p className="fl-muted">
        在线支付提交凭证后由系统直接确认到账，无需管理员人工审核；以下展示最近 30 笔在线收款记录。
      </p>
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !list.length ? (
        <p className="fl-muted">暂无在线收款记录。</p>
      ) : (
        list.map((order) => (
          <div key={order.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>
                {order.restaurantName} · {order.orderNo}
              </b>
              <span className="fl-tag fl-tag-approved">已自动到账</span>
            </div>
            <p className="fl-meta">
              金额：<b>{fmtMoney(order.totalCents)}</b> · 方式：{order.payMethodText} · 用户：{order.contactName}（
              {order.contactPhone}）
            </p>
            <p className="fl-meta">
              下单：{order.createdAt}
              {order.paidAt ? ` · 到账：${order.paidAt}` : ''}
              {order.payNote ? ` · 备注：${order.payNote}` : ''}
            </p>
            {order.payProofUrl ? (
              <p className="fl-meta">
                凭证：
                <a href={order.payProofUrl} target="_blank" rel="noreferrer">
                  查看凭证图片
                </a>
              </p>
            ) : null}
          </div>
        ))
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 收款与配送配置 */
function DeliveryPanel({ toast }) {
  const [config, setConfig] = useState(null);
  const [form, setForm] = useState({
    wechatQr: '',
    alipayQr: '',
    baseFeeYuan: '',
    baseKm: '',
    perKmYuan: '',
    freeThresholdYuan: '',
    peakFeeYuan: '',
  });
  const [uploading, setUploading] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get('/admin/settings')
      .then((res) => {
        const c = res.config;
        setConfig(c);
        setForm({
          wechatQr: c.payWechatQr || '',
          alipayQr: c.payAlipayQr || '',
          baseFeeYuan: centsToYuan(c.deliveryBaseFeeCents),
          baseKm: String(c.deliveryBaseKm),
          perKmYuan: centsToYuan(c.deliveryPerKmCents),
          freeThresholdYuan: centsToYuan(c.deliveryFreeThresholdCents),
          peakFeeYuan: centsToYuan(c.deliveryPeakFeeCents),
        });
      })
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const upload = async (key, e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(key);
    try {
      const url = await uploadFile(file);
      setForm((f) => ({ ...f, [key]: url }));
      toast('收款码已上传', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading('');
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const baseKm = Number(form.baseKm);
    if (!Number.isFinite(baseKm) || baseKm <= 0) return toast('起步公里数需大于 0', 'error');
    setSaving(true);
    try {
      const res = await api.post('/admin/settings', {
        payWechatQr: form.wechatQr,
        payAlipayQr: form.alipayQr,
        deliveryBaseFeeCents: yuanToCents(form.baseFeeYuan),
        deliveryBaseKm: baseKm,
        deliveryPerKmCents: yuanToCents(form.perKmYuan),
        deliveryFreeThresholdCents: yuanToCents(form.freeThresholdYuan),
        deliveryPeakFeeCents: yuanToCents(form.peakFeeYuan),
      });
      setConfig(res.config);
      toast('收款与配送配置已保存', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">收款码与配送费规则</h2>
      {!config ? (
        <p className="fl-muted">加载中…</p>
      ) : (
        <form className="fl-form fl-form-narrow" onSubmit={save}>
          <p className="fl-sub-title">个人收款码（食客扫码转账到这两个账户）</p>
          <label className="fl-field">
            <span className="fl-label">微信收款码图片</span>
            <input type="file" accept="image/*" onChange={(e) => upload('wechatQr', e)} disabled={uploading === 'wechatQr'} />
          </label>
          {form.wechatQr ? (
            <div className="fl-img-preview">
              <img src={form.wechatQr} alt="微信收款码" />
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setForm((f) => ({ ...f, wechatQr: '' }))}>
                移除
              </button>
            </div>
          ) : null}
          <label className="fl-field">
            <span className="fl-label">支付宝收款码图片</span>
            <input type="file" accept="image/*" onChange={(e) => upload('alipayQr', e)} disabled={uploading === 'alipayQr'} />
          </label>
          {form.alipayQr ? (
            <div className="fl-img-preview">
              <img src={form.alipayQr} alt="支付宝收款码" />
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setForm((f) => ({ ...f, alipayQr: '' }))}>
                移除
              </button>
            </div>
          ) : null}

          <p className="fl-sub-title">配送费规则</p>
          <div className="fl-grid2">
            <label className="fl-field">
              <span className="fl-label">起步配送费（元）</span>
              <input className="fl-input" type="number" min="0" step="0.01" value={form.baseFeeYuan} onChange={set('baseFeeYuan')} />
            </label>
            <label className="fl-field">
              <span className="fl-label">起步公里数（km）</span>
              <input className="fl-input" type="number" min="0.5" step="0.5" value={form.baseKm} onChange={set('baseKm')} />
            </label>
            <label className="fl-field">
              <span className="fl-label">超出每公里加价（元）</span>
              <input className="fl-input" type="number" min="0" step="0.1" value={form.perKmYuan} onChange={set('perKmYuan')} />
            </label>
            <label className="fl-field">
              <span className="fl-label">满额免配送费（元）</span>
              <input className="fl-input" type="number" min="0" step="1" value={form.freeThresholdYuan} onChange={set('freeThresholdYuan')} />
            </label>
            <label className="fl-field">
              <span className="fl-label">高峰时段加价（元）</span>
              <input className="fl-input" type="number" min="0" step="0.1" value={form.peakFeeYuan} onChange={set('peakFeeYuan')} />
            </label>
          </div>
          <p className="fl-hint">
            高峰时段固定为 11:30–13:30 与 17:30–19:30；满额按菜品小计判断；距离在食客开启定位且门店有坐标时按直线距离计算，否则按起步公里数计。
          </p>
          <button className="fl-btn fl-btn-primary" type="submit" disabled={saving}>
            {saving ? '保存中…' : '保存配置'}
          </button>
        </form>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 订单管理 */
const ORDER_STATUS_TABS = [
  ['', '全部'],
  ['paid', '待接单'],
  ['accepted', '已接单'],
  ['preparing', '备餐中'],
  ['ready', '待取餐'],
  ['delivering', '配送中'],
  ['delivered', '已送达'],
  ['settled', '已结算'],
  ['cancelled', '已取消'],
];

function AdminOrdersPanel({ toast }) {
  const [status, setStatus] = useState('');
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [detail, setDetail] = useState(null);
  const [riders, setRiders] = useState([]);
  const [assignMap, setAssignMap] = useState({});
  const [advice, setAdvice] = useState(null);

  useEffect(() => {
    api
      .get('/admin/riders?status=approved')
      .then((res) => setRiders(res.riders || []))
      .catch(() => {});
  }, [tick]);

  useEffect(() => {
    api
      .get('/admin/delivery/advice')
      .then((res) => setAdvice(res.advice || null))
      .catch(() => {});
  }, [tick]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/admin/orders' + (status ? '?status=' + status : ''))
      .then((res) => {
        if (alive) setOrders(res.orders || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [status, tick, toast]);

  const act = async (order, action) => {
    let note = '';
    if (action === 'cancel') {
      const input = window.prompt('请输入取消原因');
      if (input === null) return;
      note = input.trim();
      if (!note) return toast('取消请填写原因', 'error');
    }
    try {
      await api.post('/admin/orders/' + order.id + '/status', { action, note });
      toast('操作成功', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const toggleDetail = async (order) => {
    if (detail && detail.id === order.id) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.get('/orders/' + order.id);
      setDetail(res.order);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const assignRider = async (order) => {
    const riderId = assignMap[order.id];
    if (!riderId) return toast('请先选择骑手', 'error');
    try {
      await api.post('/admin/orders/' + order.id + '/assign-rider', { riderId: Number(riderId) });
      toast('已指派骑手', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const adviceMap = {};
  ((advice && advice.pendingOrders) || []).forEach((item) => {
    adviceMap[item.orderId] = item;
  });
  const routes = (advice && advice.routes) || [];

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">订单管理（平台兜底）</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          刷新
        </button>
      </div>
      <div className="fl-tabs">
        {ORDER_STATUS_TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={'fl-chip' + (status === value ? ' is-active' : '')}
            onClick={() => setStatus(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {routes.length ? (
        <div className="fl-card fl-route-card" style={{ marginTop: 0, marginBottom: 12 }}>
          <b>AI 配送路线规划（配送中订单）</b>
          {routes.map((route) => (
            <div key={route.riderId} className="fl-route-item">
              <p className="fl-meta">
                <b>{route.riderName}</b>（{route.riderPhone}）· 共 {route.stops.length} 单 · 全程约 {route.totalKm} 公里 /{' '}
                {route.totalMinutes} 分钟
              </p>
              <ol className="fl-route-stops">
                {route.stops.map((stop) => (
                  <li key={stop.orderId}>
                    {stop.orderNo} · {stop.restaurantName} → {stop.addressText} · 约 {stop.etaAt} 送达（第{' '}
                    {stop.routeIndex} 站，本段 {stop.legKm} 公里）
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      ) : null}
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !orders.length ? (
        <p className="fl-muted">该状态下没有订单。</p>
      ) : (
        orders.map((order) => (
          <div key={order.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>
                {order.orderNo} · {order.restaurantName}
              </b>
              <span className={'fl-tag fl-tag-' + (order.status === 'cancelled' ? 'muted' : 'pending')}>
                {order.statusText}
              </span>
            </div>
            <p className="fl-meta">
              实付 <b>{fmtMoney(order.totalCents)}</b> · {order.payMethodText}
              {order.payMethod !== 'cash' ? `（${order.payStatusText}）` : ''} · {order.contactName} {order.contactPhone}
            </p>
            <p className="fl-meta">
              {order.items.map((i) => `${i.dishName}×${i.quantity}`).join('、')} · 下单 {order.createdAt}
            </p>
            {order.acceptTimeout ? <p className="fl-meta fl-danger">商家接单已超时</p> : null}
            {order.riderName ? (
              <p className="fl-meta">
                骑手：{order.riderName}（{order.riderPhone}）{order.assignedAt ? ` · 指派于 ${order.assignedAt}` : ''}
              </p>
            ) : null}
            <div className="fl-actions">
              {order.status === 'ready' ? (
                <>
                  <select
                    className="fl-input"
                    style={{ height: 36, width: 'auto' }}
                    value={assignMap[order.id] || ''}
                    onChange={(e) => setAssignMap((m) => ({ ...m, [order.id]: e.target.value }))}
                  >
                    <option value="">选择骑手</option>
                    {riders.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.realName}（{r.phone}）{r.online ? ' · 在线' : ' · 离线'}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => assignRider(order)}>
                    {order.riderId ? '改派骑手' : '指派骑手'}
                  </button>
                  {!order.riderId && adviceMap[order.id] ? (
                    <div className="fl-advice-box">
                      <p className="fl-meta">
                        <b>AI 派单建议</b> · {adviceMap[order.id].etaText}
                        {adviceMap[order.id].distanceKm != null ? ` · 距客 ${adviceMap[order.id].distanceKm} 公里` : ''}
                      </p>
                      {adviceMap[order.id].recommendedRiders &&
                      adviceMap[order.id].recommendedRiders.length ? (
                        <div className="fl-advice-chips">
                          {adviceMap[order.id].recommendedRiders.map((r, index) => (
                            <button
                              key={r.riderId}
                              type="button"
                              className={
                                'fl-advice-chip' +
                                (String(assignMap[order.id] || '') === String(r.riderId) ? ' is-active' : '')
                              }
                              onClick={() => setAssignMap((m) => ({ ...m, [order.id]: String(r.riderId) }))}
                            >
                              {index === 0 ? '首选 ' : ''}
                              {r.name} · {r.reason}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="fl-meta fl-danger">暂无已认证骑手可指派</p>
                      )}
                    </div>
                  ) : null}
                </>
              ) : null}
              {order.status === 'paid' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'accept')}>
                  代接单
                </button>
              ) : null}
              {order.status === 'accepted' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'prepare')}>
                  代开始备餐
                </button>
              ) : null}
              {order.status === 'preparing' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'ready')}>
                  代备餐完成
                </button>
              ) : null}
              {order.status === 'ready' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'deliver')}>
                  开始配送
                </button>
              ) : null}
              {order.status === 'delivering' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'delivered')}>
                  已送达
                </button>
              ) : null}
              {order.status === 'delivered' ? (
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => act(order, 'settle')}>
                  支付结算
                </button>
              ) : null}
              {['paid', 'accepted', 'preparing', 'ready'].includes(order.status) ? (
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm fl-danger" onClick={() => act(order, 'cancel')}>
                  取消订单
                </button>
              ) : null}
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggleDetail(order)}>
                {detail && detail.id === order.id ? '收起进度' : '查看进度'}
              </button>
            </div>
            {detail && detail.id === order.id ? (
              <div className="fl-detail-box">
                <div className="fl-timeline">
                  {(detail.events || []).map((ev) => (
                    <div key={ev.id} className="fl-timeline-item">
                      <span className="fl-timeline-dot" />
                      <div>
                        <b>{ev.action}</b>
                        <em>
                          {ev.actorName || '系统'} · {ev.createdAt}
                        </em>
                        {ev.note ? <p className="fl-meta">{ev.note}</p> : null}
                      </div>
                    </div>
                  ))}
                  {!detail.events || !detail.events.length ? <p className="fl-muted">暂无流转记录</p> : null}
                </div>
              </div>
            ) : null}
          </div>
        ))
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 退款与异常 */
function AfterSalesPanel({ toast }) {
  const [refunds, setRefunds] = useState([]);
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([api.get('/admin/refunds?status=pending'), api.get('/admin/issues?status=open')])
      .then(([r, i]) => {
        if (!alive) return;
        setRefunds(r.refunds || []);
        setIssues(i.issues || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  const handleRefund = async (refund, action) => {
    let note = '';
    if (action === 'reject') {
      const input = window.prompt('请输入驳回原因');
      if (input === null) return;
      note = input.trim();
      if (!note) return toast('驳回需要填写原因', 'error');
    }
    try {
      await api.post('/admin/refunds/' + refund.id, { action, note });
      toast(action === 'approve' ? '已通过退款（请按原支付方式线下退回）' : '已驳回退款', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const resolveIssue = async (issue) => {
    const input = window.prompt('请输入处理结果');
    if (input === null) return;
    const resolution = input.trim();
    if (!resolution) return toast('请填写处理结果', 'error');
    try {
      await api.post('/admin/issues/' + issue.id + '/resolve', { resolution });
      toast('异常单已处理', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">退款与异常处理</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          刷新
        </button>
      </div>

      <p className="fl-sub-title">待审核退款（{refunds.length}）</p>
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !refunds.length ? (
        <p className="fl-muted">暂无待审核退款。</p>
      ) : (
        refunds.map((refund) => (
          <div key={refund.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>
                订单 {refund.orderNo} · 退款 {fmtMoney(refund.amountCents)}
              </b>
              <span className="fl-tag fl-tag-pending">{refund.statusText}</span>
            </div>
            <p className="fl-meta">原因：{refund.reason || '—'}</p>
            <p className="fl-meta">
              申请人：{refund.requestedBy || '—'} · 申请时间：{refund.createdAt}
            </p>
            <div className="fl-actions">
              <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => handleRefund(refund, 'approve')}>
                通过退款
              </button>
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm fl-danger" onClick={() => handleRefund(refund, 'reject')}>
                驳回
              </button>
            </div>
          </div>
        ))
      )}

      <p className="fl-sub-title" style={{ marginTop: 18 }}>
        待处理异常（{issues.length}）
      </p>
      {!loading && !issues.length ? (
        <p className="fl-muted">暂无待处理异常。</p>
      ) : (
        issues.map((issue) => (
          <div key={issue.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>
                {issue.issueTypeText} · 订单 {issue.orderNo}
              </b>
              <span className="fl-tag fl-tag-pending">{issue.statusText}</span>
            </div>
            <p className="fl-meta">说明：{issue.description || '—'}</p>
            <p className="fl-meta">
              提报人：{issue.reporterName}（{issue.reporterRole}） · {issue.createdAt}
            </p>
            <div className="fl-actions">
              <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => resolveIssue(issue)}>
                处理完成
              </button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 数据统计 */
const STAT_DAYS = [
  [7, '近 7 天'],
  [30, '近 30 天'],
  [90, '近 90 天'],
];

function StatsPanel({ toast }) {
  const [days, setDays] = useState(7);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [custom, setCustom] = useState(null);
  const [trendMode, setTrendMode] = useState('sales');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (custom && (custom.from || custom.to)) {
      if (custom.from) params.set('dateFrom', custom.from);
      if (custom.to) params.set('dateTo', custom.to);
    } else {
      params.set('days', String(days));
    }
    api
      .get('/admin/stats?' + params.toString())
      .then((res) => {
        if (alive) setData(res.stats || null);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [days, custom, tick, toast]);

  const pickDays = (value) => {
    setCustom(null);
    setDays(value);
    setTick((t) => t + 1);
  };

  const applyCustom = () => {
    if (draft.from && draft.to && draft.from > draft.to) {
      toast('开始日期不能晚于结束日期', 'error');
      return;
    }
    setCustom({ ...draft });
    setTick((t) => t + 1);
  };

  const isCustom = Boolean(custom && (custom.from || custom.to));
  const st = data || {};
  const trend = st.revenueTrend || [];
  const peak = trend.reduce(
    (best, d) => (trendMode === 'orders' ? (d.orderCount > best.v ? d : best) : (d.salesCents > best.v ? d : best)),
    { v: -1, date: '' },
  );

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">数据统计</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          刷新
        </button>
      </div>

      <div className="fl-toolbar">
        {STAT_DAYS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={'fl-chip' + (!isCustom && days === value ? ' is-active' : '')}
            onClick={() => pickDays(value)}
          >
            {label}
          </button>
        ))}
        <input
          type="date"
          className="fl-input"
          value={draft.from}
          onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
        />
        <span className="fl-muted">至</span>
        <input
          type="date"
          className="fl-input"
          value={draft.to}
          onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
        />
        <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={applyCustom}>
          查询
        </button>
      </div>
      {st.range && st.range.from ? (
        <p className="fl-meta">
          统计区间：{st.range.from} 至 {st.range.to}（共 {st.range.days} 天）· 按订单创建日期统计已结算/已评价订单
        </p>
      ) : null}

      {loading && !data ? (
        <p className="fl-muted">加载中…</p>
      ) : (
        <>
          <div className="fl-stat-grid">
            <div className="fl-stat-card">
              <span>平台销售额</span>
              <b>{fmtMoney(st.salesCents)}</b>
            </div>
            <div className="fl-stat-card is-accent">
              <span>平台抽成收入</span>
              <b>{fmtMoney(st.platformIncomeCents)}</b>
            </div>
            <div className="fl-stat-card">
              <span>商家收入合计</span>
              <b>{fmtMoney(st.merchantIncomeCents)}</b>
            </div>
            <div className="fl-stat-card">
              <span>成交订单数</span>
              <b>{st.orderCount || 0} 单</b>
            </div>
            <div className="fl-stat-card">
              <span>客单价</span>
              <b>{fmtMoney(st.avgOrderCents)}</b>
            </div>
            <div className="fl-stat-card">
              <span>平均评分</span>
              <b>
                {st.avgRating || 0} 分
                <small>（{st.reviewCount || 0} 条评价）</small>
              </b>
            </div>
            <div className="fl-stat-card">
              <span>食客会员</span>
              <b>{st.customerCount || 0} 人</b>
            </div>
            <div className="fl-stat-card">
              <span>已认证饭店 / 骑手</span>
              <b>
                {st.restaurantCount || 0} 家 / {st.riderCount || 0} 人
              </b>
            </div>
          </div>

          <div className="fl-card" style={{ boxShadow: 'none', border: '1px solid var(--fl-line)' }}>
            <div className="fl-panel-head">
              <b>每日趋势</b>
              <div className="fl-tabs" style={{ margin: 0 }}>
                <button
                  type="button"
                  className={'fl-chip' + (trendMode === 'sales' ? ' is-active' : '')}
                  onClick={() => setTrendMode('sales')}
                >
                  销售额
                </button>
                <button
                  type="button"
                  className={'fl-chip' + (trendMode === 'orders' ? ' is-active' : '')}
                  onClick={() => setTrendMode('orders')}
                >
                  订单数
                </button>
              </div>
            </div>
            <BarTrend
              data={trend}
              valueKey={trendMode === 'orders' ? 'orderCount' : 'salesCents'}
              format={trendMode === 'orders' ? (v) => v + ' 单' : fmtMoney}
              hint={
                trend.length
                  ? trendMode === 'orders'
                    ? `峰值 ${peak.v > 0 ? `${peak.date.slice(5)} · ${peak.v} 单` : '暂无成交'}`
                    : `峰值 ${peak.v > 0 ? `${peak.date.slice(5)} · ${fmtMoney(peak.v)}` : '暂无成交'}`
                  : ''
              }
            />
          </div>

          <div className="fl-card" style={{ boxShadow: 'none', border: '1px solid var(--fl-line)' }}>
            <b>销售额排行（Top 10 饭店）</b>
            {st.topRestaurants && st.topRestaurants.length ? (
              <div className="fl-rank-list">
                {st.topRestaurants.map((row, index) => (
                  <div key={row.restaurantId} className="fl-rank-row">
                    <span className={'fl-rank-no' + (index < 3 ? ' is-top' : '')}>{index + 1}</span>
                    <div className="fl-rank-main">
                      <b>{row.name}</b>
                      <span className="fl-meta">
                        {row.orderCount} 单 · 平台抽成 {fmtMoney(row.platformFeeCents)} · 商家收入{' '}
                        {fmtMoney(row.merchantIncomeCents)}
                      </span>
                    </div>
                    <div className="fl-rank-val">
                      <b>{fmtMoney(row.salesCents)}</b>
                      <div className="fl-rank-bar">
                        <i
                          style={{
                            width: Math.max(
                              4,
                              Math.round(
                                (row.salesCents / Math.max(1, st.topRestaurants[0].salesCents)) * 100,
                              ),
                            ) + '%',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="fl-muted">所选时间段内还没有已结算订单。</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- 后台外壳 */
const TABS = [
  ['stats', '数据统计', 'chart'],
  ['orders', '订单管理', 'clipboard'],
  ['dispatch', '配送调度', 'route'],
  ['payments', '收款记录', 'wallet'],
  ['aftersales', '退款与异常', 'alert'],
  ['users', '账号管理', 'users'],
  ['merchants', '饭店审核', 'store'],
  ['riders', '骑手审核', 'bike'],
  ['delivery', '收款与配送', 'truck'],
  ['ai', 'AI 客服', 'sparkles'],
  ['settings', '平台设置', 'settings'],
];

const MENU_GROUPS = [
  { label: '运营中心', keys: ['stats', 'orders', 'dispatch', 'payments', 'aftersales'] },
  { label: '用户与审核', keys: ['users', 'merchants', 'riders'] },
  { label: '平台配置', keys: ['ai', 'delivery', 'settings'] },
];

const ADMIN_FEATURES = [
  { icon: 'chart', title: '数据统计', desc: '平台销售额、抽成收入、趋势与商家排行' },
  { icon: 'clipboard', title: '订单管理', desc: '全平台订单查询、AI 派单改派与结算' },
  { icon: 'wallet', title: '收款记录', desc: '在线支付自动到账记录查询' },
  { icon: 'alert', title: '退款与异常', desc: '退款审核与异常订单处理' },
  { icon: 'users', title: '账号管理', desc: '账号查询、启停与状态管理' },
  { icon: 'store', title: '饭店审核', desc: '饭店入驻审核、驳回与停用' },
  { icon: 'bike', title: '骑手审核', desc: '骑手申请审核、驳回与停用' },
  { icon: 'truck', title: '收款与配送', desc: '平台收款码与配送费规则设置' },
  { icon: 'settings', title: '平台设置', desc: '平台抽成比例与客服电话配置' },
];

export default function Admin() {
  const nav = useNavigate();
  const toast = useToast();
  const { user, ready, logout } = useAuth();
  const [tab, setTab] = useState(() => location.hash === '#ai' ? 'ai' : 'stats');

  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  if (!ready) {
    return <div className="fl-loading">正在加载…</div>;
  }
  if (!user) {
    return <EndLanding endKey="admin" features={ADMIN_FEATURES} />;
  }
  if (user.role !== 'admin') {
    window.location.replace(homeFor(user));
    return <div className="fl-loading">正在前往对应端…</div>;
  }

  const currentTab = TABS.find(([key]) => key === tab) || TABS[0];
  const today = new Date();
  const dateText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate(),
  ).padStart(2, '0')}`;

  return (
    <div className="fl-shell">
      <AppTop
        role="平台管理中心"
        right={
          <>
            <span className="fl-date-chip">
              <Icon name="calendar" size={15} />
              {dateText}
            </span>
            <span className="fl-user-chip">
              <span className="fl-avatar">{(user.nickname || '管').slice(0, 1)}</span>
              {user.nickname}
            </span>
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
              退出
            </button>
          </>
        }
      />
      <div className="fl-layout">
        <aside className="fl-side">
          {MENU_GROUPS.map((group) => (
            <div key={group.label} className="fl-side-group">
              <small>{group.label}</small>
              {group.keys.map((key) => {
                const item = TABS.find(([k]) => k === key);
                return (
                  <button
                    key={key}
                    type="button"
                    className={'fl-side-btn' + (tab === key ? ' is-active' : '')}
                    onClick={() => setTab(key)}
                  >
                    <Icon name={item[2]} size={19} />
                    <span>{item[1]}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </aside>
        <main className="fl-workspace">
          <div className="fl-ws-head">
            <h2>{currentTab[1]}</h2>
            <span className="fl-meta">平台管理员 · {user.phone || user.nickname}</span>
          </div>
          <div className="fl-ws-body">
            {tab === 'stats' ? <StatsPanel toast={toast} /> : null}
            {tab === 'users' ? <UsersPanel toast={toast} /> : null}
            {tab === 'merchants' ? <MerchantsPanel toast={toast} /> : null}
            {tab === 'riders' ? <RidersPanel toast={toast} /> : null}
            {tab === 'orders' ? <AdminOrdersPanel toast={toast} /> : null}
            {tab === 'dispatch' ? <DispatchPanel toast={toast} /> : null}
            {tab === 'payments' ? <PaymentsPanel toast={toast} /> : null}
            {tab === 'aftersales' ? <AfterSalesPanel toast={toast} /> : null}
            {tab === 'delivery' ? <DeliveryPanel toast={toast} /> : null}
            {tab === 'ai' ? <SupportSettings /> : null}
            {tab === 'settings' ? <SettingsPanel toast={toast} /> : null}
          </div>
        </main>
      </div>
      <nav className="fl-mobilenav">
        {TABS.map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            className={tab === key ? 'is-active' : ''}
            onClick={() => setTab(key)}
          >
            <Icon name={icon} size={21} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

/* ================================================================ 配送调度（地图 / 顺路合并 / 超时预警 / 改派 / 误差评估） */
function dispatchFleetMarkers(advice) {
  const list = [];
  (advice.routes || []).forEach((rt) => {
    (rt.stops || []).forEach((step) => {
      if (step.lat != null && step.lng != null) {
        list.push({
          lat: step.lat,
          lng: step.lng,
          kind: step.action === 'pickup' ? 'shop' : 'dest',
          label: step.action === 'pickup' ? '取' : '送',
          title: `${rt.riderName} 第 ${step.seq} 站 · ${step.action === 'pickup' ? '取餐' : '送达'} ${step.label} · 约 ${step.arriveAt}`,
        });
      }
    });
    if (rt.lat != null && rt.lng != null) {
      list.push({
        lat: rt.lat,
        lng: rt.lng,
        kind: 'rider',
        label: '骑',
        highlight: true,
        title: `骑手 ${rt.riderName}${rt.positionFresh ? '（' + rt.lastLocationAt + '）' : '（位置待更新）'} · 在手 ${rt.activeCount} 单`,
      });
    }
  });
  (advice.pendingOrders || []).forEach((po) => {
    if (po.shopLat != null && po.shopLng != null) {
      list.push({
        lat: po.shopLat,
        lng: po.shopLng,
        kind: 'shop',
        label: '待',
        title: `待派单 ${po.orderNo} · ${po.restaurantName}`,
      });
    }
    if (po.lat != null && po.lng != null) {
      list.push({
        lat: po.lat,
        lng: po.lng,
        kind: 'dest',
        label: '送',
        title: `待派单收货地址 · ${po.addressText}`,
      });
    }
  });
  (advice.riders || []).forEach((r) => {
    if (r.online && r.lat != null && r.lng != null && !(advice.routes || []).some((x) => x.riderId === r.id)) {
      list.push({
        lat: r.lat,
        lng: r.lng,
        kind: 'me',
        label: '闲',
        title: `空闲骑手 ${r.name}${r.positionFresh ? '（' + r.lastLocationAt + '）' : '（位置待更新）'}`,
      });
    }
  });
  return list;
}

function dispatchFleetLines(advice) {
  return (advice.routes || [])
    .filter((rt) => rt.polyline && rt.polyline.length > 1)
    .map((rt) => ({ points: rt.polyline, color: '#ff591c', weight: 4, opacity: 0.8 }));
}

function DispatchPanel({ toast }) {
  const [advice, setAdvice] = useState(null);
  const [evaluation, setEvaluation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [busyKey, setBusyKey] = useState('');
  const [evalDays, setEvalDays] = useState(30);

  useEffect(() => {
    let alive = true;
    api
      .get('/admin/delivery/advice')
      .then((res) => {
        if (alive) setAdvice(res.advice || null);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  useEffect(() => {
    let alive = true;
    api
      .get('/admin/delivery/evaluation?days=' + evalDays)
      .then((res) => {
        if (alive) setEvaluation(res.evaluation || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [evalDays, tick]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') setTick((t) => t + 1);
    }, 20000);
    return () => clearInterval(timer);
  }, []);

  if (loading && !advice) {
    return (
      <section className="fl-panel">
        <div className="fl-loading-card">
          <Icon name="clock" size={20} />
          <span>正在加载配送调度数据…</span>
        </div>
      </section>
    );
  }
  if (!advice) {
    return (
      <section className="fl-panel">
        <p className="fl-muted">暂无调度数据</p>
      </section>
    );
  }

  const capacity = advice.capacity || {};
  const alerts = advice.alerts || [];
  const reassign = advice.reassignSuggestions || [];
  const pending = advice.pendingOrders || [];
  const routes = advice.routes || [];
  const onlineRiders = advice.riders || [];

  const assignRider = async (order, rider) => {
    const key = order.orderId + '-' + rider.riderId;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await api.post('/admin/orders/' + order.orderId + '/assign-rider', { riderId: rider.riderId });
      toast(`已指派 ${rider.name} 配送订单 ${order.orderNo}`, 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusyKey('');
    }
  };

  const doReassign = async (orderId, orderNo, riderId, riderName) => {
    const key = 'reassign-' + orderId;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await api.post('/admin/orders/' + orderId + '/reassign', {
        riderId,
        reason: '系统派单建议：超时预警/运力优化改派',
      });
      toast(`订单 ${orderNo} 已改派给 ${riderName}`, 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusyKey('');
    }
  };

  const fleetKey =
    'fleet-' +
    routes.map((r) => r.riderId + ':' + r.stops.map((s) => s.orderId + s.action).join('.')).join('|') +
    pending.map((p) => p.orderId).join(',');

  return (
    <section className="fl-panel fl-dispatch">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">配送调度</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          <Icon name="refresh" size={15} /> 刷新调度
        </button>
      </div>

      <div className="fl-stat-grid is-compact">
        <div className="fl-stat-card">
          <span>在线骑手</span>
          <b>
            {capacity.onlineRiderCount || 0} / {capacity.riderCount || 0}
          </b>
        </div>
        <div className="fl-stat-card">
          <span>在手配送单</span>
          <b>{capacity.activeOrderCount || 0} 单</b>
        </div>
        <div className="fl-stat-card">
          <span>待派单</span>
          <b>{capacity.pendingOrderCount || 0} 单</b>
        </div>
        <div className="fl-stat-card is-accent">
          <span>超时预警 / 已超时</span>
          <b>{alerts.length} 单</b>
        </div>
      </div>

      <div className={'fl-dispatch-banner' + (capacity.shortage ? ' is-warn' : '')}>
        <b>
          <Icon name={capacity.shortage ? 'alert' : 'check'} size={16} />
          {capacity.shortage ? '运力不足预警' : '运力正常'}
          {capacity.onlineRiderCount ? ` · 人均在手 ${capacity.loadPerOnlineRider} 单` : ''}
        </b>
        {(capacity.tips || []).map((tip, idx) => (
          <p key={idx} className="fl-meta">
            · {tip}
          </p>
        ))}
      </div>

      <div className="fl-card fl-dispatch-map-card" style={{ boxShadow: 'none', marginTop: 14 }}>
        <div className="fl-list-head">
          <b>
            <Icon name="mapPin" size={16} style={{ display: 'inline-block', verticalAlign: '-3px' }} /> 全城配送地图
          </b>
          <span className="fl-meta">{advice.generatedAt}</span>
        </div>
        <MapView
          height={300}
          fitKey={fleetKey}
          markers={dispatchFleetMarkers(advice)}
          lines={dispatchFleetLines(advice)}
        />
        <div className="fl-map-legend">
          <span>
            <i className="fl-lg fl-lg-shop" /> 商家 / 取餐点
          </span>
          <span>
            <i className="fl-lg fl-lg-dest" /> 收货地址
          </span>
          <span>
            <i className="fl-lg fl-lg-rider" /> 配送中骑手
          </span>
          <span>
            <i className="fl-lg fl-lg-idle" /> 空闲在线骑手
          </span>
          <span>
            <i className="fl-lg fl-lg-track" /> 橙色线为 AI 规划路网路线
          </span>
        </div>
      </div>

      <h3 className="fl-sub-title">超时预警与改派建议（{alerts.length}）</h3>
      {!alerts.length ? (
        <p className="fl-muted">当前没有超时预警订单，所有进行中订单均预计准时送达。</p>
      ) : (
        <div className="fl-dispatch-list">
          {alerts.map((a) => {
            const sug = reassign.find((s) => s.orderId === a.orderId);
            return (
              <div key={a.orderId} className="fl-list-card fl-alert-card">
                <div className="fl-list-head">
                  <b>
                    {a.orderNo} · {a.restaurantName}
                  </b>
                  <span className={'fl-tag ' + (a.risk === 'overdue' ? 'fl-tag-rejected' : 'fl-tag-pending')}>
                    {a.riskText}
                    {a.lateMinutes ? ` ${a.lateMinutes} 分钟` : ''}
                  </span>
                </div>
                <p className="fl-meta">
                  状态：{a.statusText} · 骑手：{a.riderName || '未指派'} · 承诺 {a.promisedAt} · 预计{' '}
                  {a.etaAt}（{a.etaMinutes} 分钟）
                </p>
                <p className="fl-meta">收货：{a.addressText}</p>
                {sug ? (
                  <div className="fl-reassign-box">
                    <p className="fl-meta">
                      <b>改派建议：</b>
                      {sug.fromRiderName} → {sug.toRiderName}（{sug.reason}）
                    </p>
                    <button
                      type="button"
                      className="fl-btn fl-btn-primary fl-btn-sm"
                      disabled={busyKey === 'reassign-' + a.orderId}
                      onClick={() => doReassign(a.orderId, a.orderNo, sug.toRiderId, sug.toRiderName)}
                    >
                      {busyKey === 'reassign-' + a.orderId ? '改派中…' : `采纳改派给 ${sug.toRiderName}`}
                    </button>
                  </div>
                ) : (
                  <p className="fl-meta">暂无可改派骑手：建议联系当前骑手催单，或合并顺路单分担运力。</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <h3 className="fl-sub-title">待派单与顺路合并建议（{pending.length}）</h3>
      {!pending.length ? (
        <p className="fl-muted">当前没有待派单订单。</p>
      ) : (
        <div className="fl-dispatch-list">
          {pending.map((po) => (
            <div key={po.orderId} className="fl-list-card">
              <div className="fl-list-head">
                <b>
                  {po.orderNo} · {po.restaurantName}
                </b>
                <span className="fl-tag fl-tag-orange">
                  预计 {po.etaAt} 送达（约 {po.etaMinutes} 分钟）
                </span>
              </div>
              <p className="fl-meta">
                收货：{po.contactName} {po.contactPhone} · {po.addressText} · 约 {po.distanceKm} km
              </p>
              <div className="fl-cand-list">
                {(po.recommendedRiders || []).map((c, idx) => (
                  <div key={c.riderId} className="fl-cand-row">
                    <div className="fl-cand-main">
                      <b>
                        {idx === 0 ? '首选 ' : ''}
                        {c.name}
                        {c.combine ? <span className="fl-tag fl-tag-blue">顺路合并</span> : null}
                        {!c.online ? <span className="fl-tag fl-tag-muted">离线</span> : null}
                      </b>
                      <p className="fl-meta">
                        预计 {c.etaAt} 送达（{c.etaMinutes} 分钟）· 评分 {c.ratingAvg || '—'} · {c.reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={'fl-btn fl-btn-sm ' + (idx === 0 ? 'fl-btn-primary' : 'fl-btn-ghost')}
                      disabled={busyKey === po.orderId + '-' + c.riderId}
                      onClick={() => assignRider(po, c)}
                    >
                      {busyKey === po.orderId + '-' + c.riderId ? '指派中…' : '指派'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <h3 className="fl-sub-title">骑手合并配送路线（{routes.length}）</h3>
      {!routes.length ? (
        <p className="fl-muted">当前没有配送中的骑手路线。</p>
      ) : (
        <div className="fl-dispatch-list">
          {routes.map((rt) => (
            <div key={rt.riderId} className="fl-list-card">
              <div className="fl-list-head">
                <b>
                  {rt.riderName} · 在手 {rt.activeCount} 单
                  {rt.online ? '（在线）' : '（离线）'}
                </b>
                <span className="fl-tag fl-tag-approved">
                  共 {rt.totalKm} km · 约 {rt.totalMinutes} 分钟
                </span>
              </div>
              <p className="fl-meta">{rt.summary}</p>
              <div className="fl-route-steps">
                {(rt.stops || []).map((step) => (
                  <div key={step.seq + '-' + step.action + '-' + step.orderId} className="fl-route-step">
                    <span className={'fl-route-seq ' + (step.action === 'pickup' ? 'is-pick' : 'is-drop')}>
                      {step.seq}
                    </span>
                    <div className="fl-route-step-body">
                      <b>
                        {step.action === 'pickup' ? '取餐' : '送达'} · {step.label}（订单 {step.orderNo}）
                      </b>
                      <p className="fl-meta">
                        约 {step.arriveAt} 到达 · 本段 {step.legKm} km / {step.legMinutes} 分钟
                        {step.waitMinutes ? ` · 等待出餐 ${step.waitMinutes} 分钟` : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <h3 className="fl-sub-title">预测误差评估与模型指标</h3>
      <div className="fl-eval-head">
        <span className="fl-meta">评估区间：</span>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            className={'fl-chip' + (evalDays === d ? ' is-active' : '')}
            onClick={() => setEvalDays(d)}
          >
            近 {d} 天
          </button>
        ))}
      </div>
      {!evaluation ? (
        <p className="fl-muted">评估数据加载中…</p>
      ) : (
        <>
          <div className="fl-eval-title">历史回放误差（{evaluation.backtest.samples} 单）</div>
          <div className="fl-stat-grid is-compact">
            <div className="fl-stat-card">
              <span>MAE 平均绝对误差</span>
              <b>{evaluation.backtest.maeMinutes} 分钟</b>
            </div>
            <div className="fl-stat-card">
              <span>RMSE 均方根误差</span>
              <b>{evaluation.backtest.rmseMinutes} 分钟</b>
            </div>
            <div className="fl-stat-card">
              <span>MAPE 平均百分比误差</span>
              <b>{evaluation.backtest.mapePercent}%</b>
            </div>
            <div className="fl-stat-card is-accent">
              <span>±5 分钟命中率</span>
              <b>{evaluation.backtest.within5Rate}%</b>
            </div>
          </div>
          <div className="fl-stat-grid is-compact">
            <div className="fl-stat-card">
              <span>±10 分钟命中率</span>
              <b>{evaluation.backtest.within10Rate}%</b>
            </div>
            <div className="fl-stat-card">
              <span>平均偏差（正=偏早）</span>
              <b>{evaluation.backtest.biasMinutes} 分钟</b>
            </div>
            <div className="fl-stat-card">
              <span>在线预测样本</span>
              <b>{evaluation.online.samples} 单</b>
            </div>
            <div className="fl-stat-card">
              <span>在线预测 MAE</span>
              <b>{evaluation.online.samples ? evaluation.online.maeMinutes + ' 分钟' : '—'}</b>
            </div>
          </div>
          <p className="fl-meta">
            模型：基础耗时 {evaluation.model.intercept} 分钟 + 每公里 {evaluation.model.minutesPerKm} 分钟（约{' '}
            {evaluation.model.avgSpeedKmh} km/h）+ 高峰系数 ×{evaluation.model.peakFactor}；样本{' '}
            {evaluation.model.samples} 单{evaluation.model.calibrated ? '（已用历史数据校准）' : '（样本不足，采用默认参数）'}。
          </p>
          <div className="fl-eval-buckets">
            {(evaluation.byDistance || []).map((b) => (
              <span key={b.label} className="fl-eval-bucket">
                {b.label}：{b.samples} 单 · MAE {b.maeMinutes} 分钟
              </span>
            ))}
          </div>
          <p className="fl-meta">{evaluation.note}</p>
        </>
      )}
    </section>
  );
}
