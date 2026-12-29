import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import MapView from '../components/MapView';
import { homeFor, useAuth } from '../auth';
import { getCurrentPosition } from '../geo';
import { Icon } from '../icons';
import { AppTop, EndLanding, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { Blank } from '../design/controls';
import { useAsk } from '../design/ActionDialog';
import { Scene } from '../design/scenes';

function riderRouteMarkers(route, routeData) {
  const list = [];
  if (route && route.rider && route.rider.lat != null && route.rider.lng != null) {
    list.push({
      lat: route.rider.lat,
      lng: route.rider.lng,
      kind: 'rider',
      label: '我',
      highlight: true,
      title: `我的位置${route.rider.positionFresh ? '（' + route.rider.lastLocationAt + '）' : '（位置待更新）'}`,
    });
  }
  (routeData.stops || []).forEach((step) => {
    if (step.lat != null && step.lng != null) {
      list.push({
        lat: step.lat,
        lng: step.lng,
        kind: step.action === 'pickup' ? 'shop' : 'dest',
        label: String(step.seq),
        title: `${step.action === 'pickup' ? '取餐' : '送达'} ${step.label} · 约 ${step.arriveAt}`,
      });
    }
  });
  return list;
}

function riderRouteLines(routeData) {
  if (routeData.polyline && routeData.polyline.length > 1) {
    return [{ points: routeData.polyline, color: '#ff591c', weight: 4, opacity: 0.85 }];
  }
  return [];
}

function RoutePlan({ route }) {
  const [open, setOpen] = useState(false);
  const plan = route.route;
  const warnings = route.warnings || [];
  const next = plan.stops[0];
  return (
    <section className="route-plan">
      <button type="button" className="route-overview" onClick={() => setOpen(!open)} aria-expanded={open}>
        <i><Icon name="route" size={21} /></i>
        <span>
          <b>智能配送路线</b>
          <span>{plan.stops.length} 站 · {plan.totalKm} km · 约 {plan.totalMinutes} 分钟</span>
          {warnings.length > 0 && <strong>{warnings.length} 单超时预警</strong>}
        </span>
        <span className="route-next">下一站 · {next.action === 'pickup' ? '取餐' : '送达'} {next.label}</span>
        <span className="route-action">{open ? '收起' : '查看地图'}<Icon name="chevronDown" size={16} /></span>
      </button>
      {open && (
        <div className="route-content">
          {warnings.length > 0 && (
            <div className="fl-rider-warn">
              <b>超时预警</b>
              {warnings.map((w) => (
                <p key={w.orderId}>
                  {w.orderNo} · {w.riskText}（承诺 {w.promisedAt}，预计 {w.etaAt}
                  {w.lateMinutes ? '，超时约 ' + w.lateMinutes + ' 分钟' : ''}）
                </p>
              ))}
            </div>
          )}
          <div className="route-layout">
            <MapView height={252}
              fitKey={'rider-route-' + plan.stops.map((s) => s.orderId + ':' + s.action).join(',')}
              markers={riderRouteMarkers(route, plan)} lines={riderRouteLines(plan)} />
            <ol className="fl-route-steps" tabIndex={0} aria-label="配送顺序">
              {plan.stops.map((step) => (
                <li key={step.seq + '-' + step.action + '-' + step.orderId} className="fl-route-step">
                  <span className={'fl-route-seq ' + (step.action === 'pickup' ? 'is-pick' : 'is-drop')}>{step.seq}</span>
                  <div className="fl-route-step-body">
                    <b>{step.action === 'pickup' ? '取餐' : '送达'} · {step.label}</b>
                    <p className="fl-meta">{step.address}{step.waitMinutes ? ' · 预计等餐 ' + step.waitMinutes + ' 分钟' : ''}</p>
                    <p className="fl-meta">订单 {step.orderNo} · 约 {step.arriveAt} 到达（本段 {step.legKm} km / {step.legMinutes} 分钟）</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <p className="fl-meta">
            {plan.summary}{route.rider && !route.rider.positionFresh ? ' · 位置待更新，起点按商家位置估算' : ''}
          </p>
        </div>
      )}
    </section>
  );
}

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
  { icon: 'bike', title: '在线接单', panel: 'ready', desc: '切换在线状态，等待平台指派配送订单' },
  { icon: 'bag', title: '待取餐任务', panel: 'ready', desc: '查看取餐门店、订单菜品与顾客备注' },
  { icon: 'truck', title: '配送中', desc: '确认送达、上报位置与异常反馈' },
  { icon: 'route', title: '配送路线', panel: 'delivering', desc: 'AI 预计送达时间与多单配送顺序建议' },
  { icon: 'history', title: '历史订单', panel: 'done', desc: '查看已送达与已完成的配送记录' },
];

export default function RiderHome() {
  const nav = useNavigate();
  const toast = useToast();
  const ask = useAsk();
  const { user, ready, rider, refresh, logout } = useAuth();
  const [onlineBusy, setOnlineBusy] = useState(false);
  const { hash } = useLocation();
  const tab = TABS.find(([key]) => '#' + key === hash)?.[0] || TABS[0][0];
  const setTab = (key) => nav('/#' + key);
  const [active, setActive] = useState([]);
  const [history, setHistory] = useState([]);
  const [limit, setLimit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [route, setRoute] = useState(null);
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const [autoLoc, setAutoLoc] = useState(() => sessionStorage.getItem('fl-rider-tracking') !== 'off');
  const [locState, setLocState] = useState({ lastAt: '', error: '' });
  const approved = user?.role === 'rider' && rider?.status === 'approved';
  const done = tab === 'done';
  const activeRef = useRef([]);
  activeRef.current = active;
  const tracking = approved && autoLoc && Boolean(rider.online || active.length);

  const toggleTracking = () => {
    sessionStorage.setItem('fl-rider-tracking', autoLoc ? 'off' : 'on');
    setAutoLoc(!autoLoc);
    setLocState((s) => ({ ...s, error: '' }));
  };

  // 合并路线接口同时返回进行中订单；路线暂不可用时回退到原有任务列表。
  useEffect(() => {
    if (!approved) return;
    let live = true;
    let timer;
    const load = async (initial) => {
      if (initial) setLoading(true);
      try {
        if (!initial && document.hidden) return;
        let result;
        try {
          result = await api.get('/rider/route');
          if (!result.orders) throw new Error('暂无路线');
        } catch {
          if (!live) return;
          result = await api.get('/rider/orders?tab=active');
        }
        if (!live) return;
        setRoute(result.route ? result : null);
        setRouteUnavailable(!result.route);
        setActive(result.orders || []);
        if (!done) setError('');
      } catch (err) {
        if (live && !done) setError(err.message);
      } finally {
        if (live) {
          if (!done) setLoading(false);
          timer = setTimeout(() => load(false), 15000);
        }
      }
    };
    load(true);
    return () => { live = false; clearTimeout(timer); };
  }, [approved, done, tick]);

  useEffect(() => {
    if (!approved || !done) return;
    let live = true;
    setLoading(true);
    setError('');
    api.get('/rider/orders?tab=done').then((data) => {
      if (live) setHistory(data.orders || []);
    }).catch((err) => {
      if (live) setError(err.message);
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [approved, done, tick]);

  const reload = () => setTick((n) => n + 1);
  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  const reportPosition = async (orderId, stopped = () => false) => {
    try {
      const pos = await getCurrentPosition();
      if (stopped()) return;
      await api.post('/rider/location', { lat: pos.lat, lng: pos.lng, orderId: orderId || undefined });
      if (stopped()) return;
      const now = new Date();
      const lastAt = [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map((n) => String(n).padStart(2, '0')).join(':');
      setLocState({ lastAt, error: '' });
    } catch (err) {
      if (stopped()) return;
      setLocState((s) => ({ ...s, error: err.message || '定位失败' }));
      return err.message || '定位失败';
    }
  };

  // 只在骑手在线或仍有配送任务、且页面可见时自动上报。
  useEffect(() => {
    if (!tracking) return;
    let stopped = false;
    let timer;
    async function run() {
      if (!document.hidden) {
        const tasks = activeRef.current;
        const target = tasks.find((o) => o.status === 'delivering') || tasks[0];
        await reportPosition(target?.id, () => stopped || document.hidden);
      }
      if (!stopped) timer = setTimeout(run, 20000);
    }
    run();
    return () => { stopped = true; clearTimeout(timer); };
  }, [tracking]);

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

  const advance = async (order) => {
    const delivering = order.status === 'delivering';
    const cash = order.payMethod === 'cash' && order.payStatus !== 'paid';
    const answer = await ask({
      title: delivering ? '确认已送达？' : '确认已取餐？',
      description: delivering ? '请核对送达地址：' + order.addressText : '请与门店核对订单：' + order.orderNo,
      extra: cash && delivering ? <p className="cash-alert">本单为货到付款，请先确认代收 {fmtMoney(order.totalCents)}。</p> : null,
      label: delivering ? '送达备注' : undefined,
      placeholder: '如：已交给收货人',
      required: false,
      confirm: delivering ? '确认送达' : '开始配送',
    });
    if (!answer || pending) return;
    setPending(order.id);
    try {
      await api.post('/rider/orders/' + order.id + (delivering ? '/delivered' : '/pickup'),
        delivering ? { note: answer.value } : {});
      toast(delivering ? '已确认送达' : '已取餐，开始配送', 'ok');
      if (!delivering) setTab('delivering');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setPending(null);
    }
  };

  const reportLocation = async (order) => {
    if (locating) return;
    setLocating(true);
    const message = await reportPosition(order?.id);
    setLocating(false);
    if (message) toast(message, 'error');
    else {
      toast('位置已上报', 'ok');
      reload();
    }
  };

  const reportIssue = async (order) => {
    const answer = await ask({
      title: '提报配送异常', description: order.orderNo, label: '异常描述',
      placeholder: '如：联系不上顾客、地址错误、餐品洒漏', confirm: '提交异常',
    });
    if (!answer) return;
    try {
      await api.post('/orders/' + order.id + '/issue', {
        issueType: 'rider_abnormal',
        description: answer.value,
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
    return <EndLanding endKey="rider" features={RIDER_FEATURES} tabs={TABS} />;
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

  const orders = done ? history : active.filter((order) => order.status === tab);
  const online = rider.online;

  return (
    <>
      <AppTop role="骑手工作台" right={
        <>
          <span className="fl-user-chip"><span className="fl-avatar">{rider.realName?.[0] || '骑'}</span>{rider.realName}</span>
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
            <Icon name="exit" size={16} />退出
          </button>
        </>
      } />
      <main className="dispatch">
        <section className={'rider-banner' + (online ? '' : ' is-offline')}>
          <Scene role="rider" />
          <div>
            <div className="rider-top">
              <h1>{rider.realName || user.nickname}</h1>
              <button type="button" role="switch" aria-checked={online} aria-label="在线接单"
                disabled={onlineBusy} onClick={toggleOnline} className="availability">
                <i />{onlineBusy ? '切换中' : online ? '在线接单' : '离线休息'}
              </button>
            </div>
            <p>
              <span><Icon name="bike" size={17} />{rider.vehicleType || '骑手'}</span>
              {rider.ratingAvg > 0 && <span><Icon name="star" size={15} fill="currentColor" />{Number(rider.ratingAvg).toFixed(1)}</span>}
              <span>{user.phone}</span>
            </p>
            <div className="dispatch-tools">
              <button type="button" disabled={locating} onClick={() => reportLocation(null)}>
                <Icon name="pin" size={17} />{locating ? '定位中…' : '上报当前位置'}
              </button>
              <button type="button" onClick={reload} disabled={loading}>
                <Icon name="refresh" size={16} />刷新任务
              </button>
            </div>
          </div>
        </section>

        <div className="fl-loc-bar">
          <span className={'fl-loc-dot' + (locState.error ? ' is-err' : locState.lastAt ? ' is-ok' : '')} />
          <span className="fl-loc-text">
            {locState.error || (
              tracking ? (locState.lastAt ? '最近上报 ' + locState.lastAt + ' · 每 20 秒更新' : '正在获取当前位置…')
                : autoLoc ? '离线休息，自动定位已暂停'
                : '自动定位已关闭' + (locState.lastAt ? ' · 最近上报 ' + locState.lastAt : '')
            )}
          </span>
          <button type="button" role="switch" aria-checked={autoLoc} aria-label="自动上报位置"
            className={'fl-toggle' + (autoLoc ? ' on' : '')} onClick={toggleTracking}>
            <i />自动上报
          </button>
        </div>
        {!done && route?.route?.stops?.length > 0 && <RoutePlan route={route} />}
        {!done && routeUnavailable && active.length > 0 && (
          <p className="fl-muted">路线暂不可用，仍可按下方订单地址取送。请稍后刷新任务。</p>
        )}

        <nav className="dispatch-tabs" aria-label="配送任务">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={tab === key}
              onClick={() => { if (tab !== key) setTab(key); setLimit(10); }}>
              {label}
              {key !== 'done' && !done && !error && !loading &&
                <b>{active.filter((task) => task.status === key).length}</b>}
            </button>
          ))}
        </nav>

        {loading ? (
          <div className="fl-loading" role="status">正在同步配送任务…</div>
        ) : error ? (
          <Blank title="任务同步失败" text={error} icon="alert">
            <button type="button" className="fl-btn fl-btn-primary" onClick={reload}>重试</button>
          </Blank>
        ) : !orders.length ? (
          <Blank icon={done ? 'history' : 'bike'} title={done ? '暂无配送记录' : tab === 'ready' ? '暂无待取餐任务' : '暂无配送中的订单'}
            text={done ? '完成配送后，订单会出现在这里。' : !online ? '当前处于离线状态，上线后可接收平台指派的订单。'
              : tab === 'ready' ? '保持在线，等待平台指派新的订单。' : '确认取餐后可在这里跟进送达进度。'} />
        ) : (
          <>
            <section className="dispatch-list">
              {(done ? orders.slice(0, limit) : orders).map((order) => {
                const cash = order.payMethod === 'cash' && order.payStatus !== 'paid';
                const pickup = order.status === 'ready';
                return (
                  <article className="delivery-ticket" key={order.id} id={'stop-' + order.id} tabIndex={-1}>
                    <header>
                      <strong>
                        <Icon name={done ? 'check' : 'clock'} size={18} />
                        {done ? order.statusText : order.etaAt ? '预计 ' + order.etaAt + ' 送达' : order.statusText}
                      </strong>
                      {order.routeIndex ? <b>第 {order.routeIndex} / {order.routeTotal} 站</b> :
                        <span>{done ? order.deliveredAt || '—' : order.statusText}</span>}
                    </header>
                    <div className="delivery-meta">
                      <span>#{order.orderNo}</span>
                      {!done && order.etaMinutes != null && <span>约 {order.etaMinutes} 分钟</span>}
                    </div>
                    {!done && ['warning', 'overdue'].includes(order.risk) && (
                      <div className="delivery-risk"><Icon name="alert" size={15} />{order.riskText} · 承诺 {order.promisedAt} 送达</div>
                    )}
                    <div className="delivery-points">
                      <RoutePoint pickup title={order.restaurantName} sub={order.restaurantAddress} phone={order.restaurantPhone} />
                      <RoutePoint title={order.addressText} sub={order.contactName} phone={order.contactPhone} />
                    </div>
                    <div className="package-line">
                      <Icon name="bag" size={16} />
                      <span>{order.items?.map((item) => item.dishName + ' ×' + item.quantity).join('、') || '暂无餐品明细'}</span>
                    </div>
                    {order.note && <p className="delivery-note">备注：{order.note}</p>}
                    <p className={cash && !done ? 'cash-alert' : 'payment-note'}>
                      <Icon name={cash ? 'money' : 'shield'} size={16} />
                      {order.payMethod === 'cash' ?
                        (cash && !done ? '货到付款 · 需代收 ' : '货到付款 · ') + fmtMoney(order.totalCents)
                        : '已在线支付 ' + fmtMoney(order.totalCents) + ' · 无需收款'}
                    </p>
                    {!done && (
                      <footer>
                        <button type="button" onClick={() => reportLocation(order)} disabled={locating}>
                          <Icon name="mapPin" size={16} />上报位置
                        </button>
                        <button type="button" onClick={() => reportIssue(order)}>
                          <Icon name="alert" size={16} />提报异常
                        </button>
                        <button type="button" className="fl-btn fl-btn-primary" onClick={() => advance(order)} disabled={!!pending}>
                          {pending === order.id ? '处理中…' : pickup ? '确认取餐' : '确认送达'}
                          <Icon name={pickup ? 'arrow' : 'check'} size={18} />
                        </button>
                      </footer>
                    )}
                  </article>
                );
              })}
            </section>
            {done && history.length > limit && (
              <button className="fl-btn fl-btn-ghost fl-btn-block" onClick={() => setLimit((n) => n + 10)}>查看更多配送记录</button>
            )}
          </>
        )}
      </main>
    </>
  );
}

function RoutePoint({ title, sub, phone, pickup }) {
  return (
    <div>
      <i>{pickup ? '取' : '送'}</i>
      <div>
        <h3>{title}</h3>
        <p>{sub}{phone && (pickup ? ' · ' : ' ')}{phone}</p>
      </div>
      {phone && <a href={'tel:' + phone} aria-label={pickup ? '联系商家' : '联系收货人'}><Icon name="phone" size={18} /></a>}
    </div>
  );
}
