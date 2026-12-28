import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { homeFor, useAuth } from '../auth';
import { Icon } from '../icons';
import { AppTop, EndLanding, useToast } from '../ui';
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

const RIDER_FEATURES = [
  { icon: 'bike', title: '在线接单', desc: '切换在线状态，等待平台指派配送订单' },
  { icon: 'bag', title: '待取餐任务', desc: '查看取餐门店、订单菜品与顾客备注' },
  { icon: 'truck', title: '配送中', desc: '确认送达、上报位置与异常反馈' },
  { icon: 'route', title: '配送路线', desc: 'AI 预计送达时间与多单配送顺序建议' },
  { icon: 'history', title: '历史订单', desc: '查看已送达与已完成的配送记录' },
];

export default function RiderHome() {
  const nav = useNavigate();
  const toast = useToast();
  const { user, ready, rider, refresh, logout } = useAuth();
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

  if (!ready) {
    return <div className="fl-loading">正在加载…</div>;
  }
  if (!user) {
    return <EndLanding endKey="rider" features={RIDER_FEATURES} />;
  }
  if (user.role !== 'rider') {
    window.location.replace(homeFor(user));
    return <div className="fl-loading">正在前往对应端…</div>;
  }

  if (!approved) {
    return (
      <div className="fl-shell">
        <AppTop
          role="骑手工作台"
          right={
            <>
              <span className="fl-user-chip">
                <span className="fl-avatar">{(user.realName || user.nickname || '骑').slice(0, 1)}</span>
                {user.realName || user.nickname}
              </span>
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
                退出登录
              </button>
            </>
          }
        />
        <div className="fl-page fl-page-narrow">
          <div className="fl-hero fl-hero-rider">
            <span className="fl-badge">骑手中心</span>
            <h1>{rider ? rider.realName : '骑手申请'}</h1>
            <p>
              {user.realName || user.nickname} · {user.phone}
            </p>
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
                <Icon name="refresh" size={15} /> 刷新审核状态
              </button>
              <button type="button" className="fl-btn fl-btn-ghost" onClick={doLogout}>
                退出登录
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="fl-shell">
      <AppTop
        role="骑手工作台"
        right={
          <>
            <button
              type="button"
              className={'fl-toggle' + (rider.online ? ' on' : '')}
              onClick={toggleOnline}
              disabled={onlineBusy}
            >
              <i />
              <span>{onlineBusy ? '切换中…' : rider.online ? '在线接单' : '离线休息'}</span>
            </button>
            <span className="fl-user-chip">
              <span className="fl-avatar">{(rider.realName || '骑').slice(0, 1)}</span>
              {rider.realName}
            </span>
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
              退出
            </button>
          </>
        }
      />
      <div className="fl-page fl-rider-page">
        <div className="fl-rider-head">
          <span className="fl-rider-avatar">{(rider.realName || '骑').slice(0, 1)}</span>
          <div className="fl-rider-info">
            <h2>
              {rider.realName}
              <span className={'fl-tag ' + (rider.online ? 'fl-tag-approved' : 'fl-tag-muted')}>
                {rider.online ? '在线接单' : '离线休息'}
              </span>
            </h2>
            <p className="fl-meta">
              <Icon name="phone" size={14} /> {user.phone} · {rider.vehicleType} · 平台指派「待取餐」订单后到店取餐
            </p>
          </div>
          <div className="fl-rider-tools">
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportLocation(null)}>
              <Icon name="mapPin" size={15} /> 上报当前位置
            </button>
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
              <Icon name="refresh" size={15} /> 刷新任务
            </button>
          </div>
        </div>

        <div className="fl-seg-tabs">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? 'is-active' : ''}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="fl-card fl-loading-card">
            <Icon name="clock" size={20} />
            <span>加载中…</span>
          </div>
        ) : !orders.length ? (
          <div className="fl-card fl-empty-card fl-empty-v2">
            <span className="fl-empty-ico">
              <Icon name="bike" size={28} />
            </span>
            <h2>暂无订单</h2>
            <p className="fl-muted">该状态下暂时没有指派给你的配送单。</p>
          </div>
        ) : (
          <div className="fl-task-list">
            {orders.map((order) => (
              <div key={order.id} className="fl-card fl-task-card">
                <div className="fl-list-head">
                  <b>#{order.orderNo}</b>
                  <span
                    className={
                      'fl-tag ' +
                      (order.status === 'delivering'
                        ? 'fl-tag-blue'
                        : order.status === 'ready'
                          ? 'fl-tag-pending'
                          : 'fl-tag-approved')
                    }
                  >
                    {order.statusText}
                  </span>
                </div>
                {order.items && order.items.length ? (
                  <div className="fl-order-items">
                    {order.items.map((item) => (
                      <span key={item.id} className="fl-order-item">
                        {item.dishName} ×{item.quantity}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="fl-addr-block">
                  <div className="fl-addr-row">
                    <span className="fl-addr-badge is-pick">取</span>
                    <div className="fl-addr-text">
                      <b>{order.restaurantName}</b>
                      <p className="fl-meta">
                        {order.restaurantAddress}
                        {order.restaurantPhone ? ` · 电话 ${order.restaurantPhone}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="fl-addr-row">
                    <span className="fl-addr-badge">送</span>
                    <div className="fl-addr-text">
                      <b>{order.addressText}</b>
                      <p className="fl-meta">
                        {order.contactName} {order.contactPhone}
                      </p>
                    </div>
                  </div>
                </div>

                {order.etaText ? (
                  <p className="fl-eta-line">
                    <Icon name="clock" size={15} />
                    <b>AI 预计：</b>
                    {order.etaText}
                  </p>
                ) : null}
                <p className="fl-meta">
                  {order.payMethod === 'cash' && order.payStatus !== 'paid'
                    ? `货到付款，需代收 ${fmtMoney(order.totalCents)}`
                    : `已在线支付 ${fmtMoney(order.totalCents)}，无需收款`}
                  {order.note ? ` · 备注：${order.note}` : ''}
                </p>

                {order.status === 'ready' ? (
                  <div className="fl-actions fl-task-actions">
                    <button type="button" className="fl-btn fl-btn-primary" onClick={() => pickup(order)}>
                      <Icon name="bag" size={17} /> 已取餐，开始配送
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
                  <div className="fl-actions fl-task-actions">
                    <button type="button" className="fl-btn fl-btn-primary" onClick={() => markDelivered(order)}>
                      <Icon name="check" size={17} /> 已送达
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
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
