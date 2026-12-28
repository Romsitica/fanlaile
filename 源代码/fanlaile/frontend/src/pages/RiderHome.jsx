import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../ui';
import { fmtMoney } from '../utils';

const STATUS_TIP = {
  pending: '申请已提交，平台管理员正在审核。通过后由平台为你指派配送订单。',
  rejected: '申请未通过，请根据驳回原因修改资料后联系平台重新审核。',
  disabled: '骑手账号当前已被平台停用，如有疑问请联系管理员。',
};

const TABS = [
  ['ready', '待取餐'],
  ['delivering', '配送中'],
  ['done', '已完成'],
];

export default function RiderHome() {
  const nav = useNavigate();
  const toast = useToast();
  const { user, rider, refresh, logout } = useAuth();
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [tab, setTab] = useState('ready');
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const approved = !!(rider && rider.status === 'approved');

  useEffect(() => {
    if (!approved) return undefined;
    let alive = true;
    setLoading(true);
    api
      .get('/rider/orders?tab=' + tab)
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
  }, [approved, tab, tick, toast]);

  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  const toggleOnline = async () => {
    if (onlineBusy || !rider) return;
    setOnlineBusy(true);
    try {
      const res = await api.post('/rider/availability', { online: !rider.online });
      toast(res.rider.online ? '已上线，等待平台派单' : '已下线', 'ok');
      await refresh();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setOnlineBusy(false);
    }
  };

  const pickup = async (order) => {
    try {
      await api.post('/rider/orders/' + order.id + '/pickup');
      toast('已取餐，开始配送', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const markDelivered = async (order) => {
    try {
      await api.post('/rider/orders/' + order.id + '/delivered', {});
      toast('已送达', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const reportLocation = (order) => {
    if (!navigator.geolocation) {
      toast('当前浏览器不支持定位', 'error');
      return;
    }
    toast('正在获取位置…', 'info');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api.post('/rider/location', {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            orderId: order ? order.id : undefined,
          });
          toast('位置已上报', 'ok');
        } catch (e) {
          toast(e.message, 'error');
        }
      },
      () => toast('定位失败，请检查浏览器定位权限', 'error'),
      { timeout: 8000 },
    );
  };

  const reportIssue = async (order) => {
    const desc = window.prompt('请描述异常（如：联系不上用户、地址错误、餐品洒漏）');
    if (desc === null) return;
    try {
      await api.post('/orders/' + order.id + '/issue', {
        issueType: 'rider_abnormal',
        description: desc.trim(),
      });
      toast('异常已提报，平台会尽快处理', 'ok');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  if (!approved) {
    return (
      <div className="fl-page">
        <div className="fl-hero">
          <span className="fl-badge">骑手中心</span>
          <h1>{rider ? rider.realName : '骑手申请'}</h1>
          <p>{user.realName || user.nickname} · {user.phone}</p>
        </div>
        <section className="fl-card">
          <div className={'fl-status fl-status-' + (rider ? rider.status : 'pending')}>
            <b>{rider ? rider.statusText : '未提交申请'}</b>
            <span>{rider ? STATUS_TIP[rider.status] : '尚未提交骑手申请，请联系平台管理员。'}</span>
          </div>
          {rider && rider.status === 'rejected' && rider.rejectReason ? (
            <p className="fl-muted fl-danger" style={{ marginTop: 8 }}>
              驳回原因：{rider.rejectReason}
            </p>
          ) : null}
          <div className="fl-actions" style={{ marginTop: 12 }}>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={() => refresh()}>
              刷新审核状态
            </button>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={doLogout}>
              退出登录
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="fl-page">
      <div className="fl-topbar">
        <div>
          <b>{rider.realName}</b>
          <span className="fl-muted"> · {user.phone}</span>
        </div>
        <div className="fl-topbar-right">
          <button
            type="button"
            className={'fl-btn fl-btn-sm ' + (rider.online ? 'fl-btn-ghost' : 'fl-btn-primary')}
            onClick={toggleOnline}
            disabled={onlineBusy}
          >
            {onlineBusy ? '切换中…' : rider.online ? '在线（点击下线）' : '离线（点击上线）'}
          </button>
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
            退出
          </button>
        </div>
      </div>

      <div className="fl-card">
        <p className="fl-muted">
          平台管理员会把「待取餐」订单指派给你。到店取餐后点击“已取餐”，送达后点击“已送达”，配送中可上报位置。
        </p>
        <div className="fl-actions" style={{ marginTop: 10 }}>
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportLocation(null)}>
            上报当前位置
          </button>
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
            刷新任务
          </button>
        </div>
      </div>

      <div className="fl-tabs">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={'fl-chip' + (tab === key ? ' is-active' : '')}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !orders.length ? (
        <div className="fl-card fl-empty-card">
          <h2>暂无订单</h2>
          <p className="fl-muted">该状态下暂时没有指派给你的配送单。</p>
        </div>
      ) : (
        orders.map((order) => (
          <div key={order.id} className="fl-card fl-order-card">
            <div className="fl-list-head">
              <b>{order.orderNo}</b>
              <span className="fl-tag fl-tag-pending">{order.statusText}</span>
            </div>
            <div className="fl-order-items">
              {(order.items || []).map((item) => (
                <span key={item.id} className="fl-order-item">
                  {item.dishName} ×{item.quantity}
                </span>
              ))}
            </div>
            <p className="fl-meta">
              <b>取餐：</b>
              {order.restaurantName} · {order.restaurantAddress}
              {order.restaurantPhone ? ` · 电话 ${order.restaurantPhone}` : ''}
            </p>
            <p className="fl-meta">
              <b>送达：</b>
              {order.addressText} · {order.contactName} {order.contactPhone}
            </p>
            <p className="fl-meta">
              {order.payMethod === 'cash' && order.payStatus !== 'paid'
                ? `货到付款，需代收 ${fmtMoney(order.totalCents)}`
                : `已在线支付 ${fmtMoney(order.totalCents)}，无需收款`}
              {order.note ? ` · 备注：${order.note}` : ''}
            </p>
            {order.etaText ? (
              <p className="fl-meta">
                <b>AI 预计：</b>
                {order.etaText}
              </p>
            ) : null}
            {order.status === 'ready' ? (
              <div className="fl-actions">
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => pickup(order)}>
                  已取餐，开始配送
                </button>
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportLocation(order)}>
                  上报位置
                </button>
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportIssue(order)}>
                  提报异常
                </button>
              </div>
            ) : null}
            {order.status === 'delivering' ? (
              <div className="fl-actions">
                <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => markDelivered(order)}>
                  已送达
                </button>
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportLocation(order)}>
                  上报位置
                </button>
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportIssue(order)}>
                  提报异常
                </button>
              </div>
            ) : null}
            {order.status === 'delivered' || order.status === 'settled' || order.status === 'reviewed' ? (
              <p className="fl-meta">送达时间：{order.deliveredAt || '—'}</p>
            ) : null}
          </div>
        ))
      )}
    </div>
  );
}
