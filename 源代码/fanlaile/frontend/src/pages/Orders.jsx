import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import MapView from '../components/MapView';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { Blank, OrderItems } from '../design/controls';
import { useAsk } from '../design/ActionDialog';

const ORDER_MAP_STATUSES = ['accepted', 'preparing', 'ready', 'delivering'];

function orderMapMarkers(mapData) {
  const list = [];
  if (mapData.shop && mapData.shop.lat != null && mapData.shop.lng != null) {
    list.push({
      lat: mapData.shop.lat,
      lng: mapData.shop.lng,
      kind: 'shop',
      label: '取',
      title: `商家：${mapData.shop.name}`,
    });
  }
  if (mapData.destination && mapData.destination.lat != null && mapData.destination.lng != null) {
    list.push({
      lat: mapData.destination.lat,
      lng: mapData.destination.lng,
      kind: 'dest',
      label: '送',
      title: `收货地址：${mapData.destination.address}`,
    });
  }
  if (mapData.rider && mapData.rider.lat != null && mapData.rider.lng != null) {
    list.push({
      lat: mapData.rider.lat,
      lng: mapData.rider.lng,
      kind: 'rider',
      label: '骑',
      highlight: true,
      title: `骑手 ${mapData.rider.name}${mapData.rider.positionFresh ? '（' + mapData.rider.updatedAt + '）' : '（位置待更新）'}`,
    });
  }
  return list;
}

function orderMapLines(mapData) {
  const lines = [];
  if (mapData.polyline && mapData.polyline.length > 1) {
    lines.push({ points: mapData.polyline, color: '#ff591c', weight: 4, opacity: 0.85 });
  }
  if (mapData.track && mapData.track.length > 1) {
    lines.push({
      points: mapData.track.map((p) => [p.lat, p.lng]),
      color: '#3376dd',
      weight: 3,
      dashArray: '6 6',
      opacity: 0.75,
    });
  }
  return lines;
}

// 只轮询临近视口的进行中订单。地图在展开时挂载，避免一页同时加载多套瓦片。
function DeliveryMap({ order, onUpdate }) {
  const el = useRef(null);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { id, status } = order;
  useEffect(() => {
    if (!window.IntersectionObserver) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '240px' });
    observer.observe(el.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let live = true;
    let timer;
    async function poll() {
      try {
        if (document.hidden) return;
        const result = await api.get('/orders/' + id + '/map');
        if (!live) return;
        setData(result.map);
        setFailed(!result.map);
        if (result.status && result.status !== status) {
          const updated = await api.get('/orders/' + id);
          if (live && updated.order) onUpdate(updated.order);
        }
      } catch {
        if (live) setFailed(true);
      } finally {
        if (live) timer = setTimeout(poll, 10000);
      }
    }
    poll();
    return () => { live = false; clearTimeout(timer); };
  }, [id, status, near, onUpdate, attempt]);

  const eta = data?.eta;
  const rider = data?.rider;
  return (
    <div className="order-tracking" ref={el}>
      {failed && (
        <div className="tracking-failed" role="status">
          {data ? '更新失败，显示上次的位置' : '暂时无法加载配送地图'}
          <button className="fl-btn fl-btn-ghost fl-btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>重试</button>
        </div>
      )}
      {!data && !failed && <div className="fl-order-map-loading"><Icon name="route" size={16} /> 正在加载配送进度…</div>}
      {data && <>
        <button className="tracking-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="route" size={18} />
          <b>配送地图</b>
          {eta && <span className={eta.risk !== 'normal' ? 'fl-danger' : ''}>{eta.riskText} · {eta.etaText}</span>}
          <Icon name="chevronDown" size={16} />
        </button>
        {open && (
          <div className="tracking-body">
            <MapView height={236} fitKey={'order-' + id} markers={orderMapMarkers(data)} lines={orderMapLines(data)} />
            <div className="fl-map-legend">
              <span><i className="fl-lg fl-lg-shop" />商家：{data.shop.name}</span>
              <span><i className="fl-lg fl-lg-dest" />收货：{data.destination.address}</span>
              <span><i className="fl-lg fl-lg-rider" />
                {rider ? '骑手 ' + rider.name + (rider.positionFresh ? ' · 更新于 ' + rider.updatedAt : ' · 位置待更新') : '等待平台指派骑手'}
              </span>
              {data.track?.length > 1 && <span><i className="fl-lg fl-lg-track" />蓝色虚线为骑手实际轨迹</span>}
            </div>
            <div className="fl-order-map-foot">
              {data.shop.phone && <a className="fl-btn fl-btn-ghost fl-btn-sm" href={'tel:' + data.shop.phone}><Icon name="phone" size={14} />联系商家</a>}
              {rider?.phone && <a className="fl-btn fl-btn-primary fl-btn-sm" href={'tel:' + rider.phone}><Icon name="phone" size={14} />联系骑手</a>}
            </div>
          </div>
        )}
      </>}
    </div>
  );
}

const FILTERS = [
  ['all', '全部', () => true],
  ['unpaid', '待支付', (o) => o.status === 'created'],
  ['active', '进行中', (o) => ['paid', 'accepted', 'preparing', 'ready', 'delivering'].includes(o.status)],
  ['done', '已完成', (o) => ['delivered', 'settled', 'reviewed'].includes(o.status)],
  ['cancelled', '已取消', (o) => o.status === 'cancelled'],
];

const ISSUE_CHOICES = [
  ['timeout', '配送超时'], ['out_of_stock', '商家缺货'], ['spilled', '餐品洒漏'],
  ['rider_abnormal', '骑手异常'], ['other', '其他'],
];

function statusTone(status) {
  if (status === 'cancelled') return 'muted';
  if (status === 'created') return 'pending';
  if (['reviewed', 'settled', 'delivered'].includes(status)) return 'approved';
  return 'pending';
}

const MY_STAT_RANGES = [
  ['7', '近 7 天'],
  ['30', '近 30 天'],
  ['all', '全部'],
];

function MyStats({ toast, tick }) {
  const [range, setRange] = useState('7');
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let alive = true;
    const query = range === 'all' ? '?all=1' : '?days=' + range;
    api
      .get('/orders/stats' + query)
      .then((res) => {
        if (alive) setStats(res.stats || null);
      })
      .catch((e) => toast(e.message, 'error'));
    return () => {
      alive = false;
    };
  }, [range, tick, toast]);

  const st = stats || {};
  return (
    <div className="fl-card fl-my-stats">
      <div className="fl-panel-head">
        <b>我的统计</b>
        <div className="fl-tabs" style={{ margin: 0 }}>
          {MY_STAT_RANGES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={'fl-chip' + (range === value ? ' is-active' : '')}
              onClick={() => setRange(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="fl-stat-grid is-compact">
        <div className="fl-stat-card is-accent">
          <span>累计消费</span>
          <b>{fmtMoney(st.spentCents)}</b>
        </div>
        <div className="fl-stat-card">
          <span>下单数</span>
          <b>{st.orderCount || 0} 单</b>
        </div>
        <div className="fl-stat-card">
          <span>已完成</span>
          <b>{st.completedCount || 0} 单</b>
        </div>
        <div className="fl-stat-card">
          <span>平均每单</span>
          <b>{fmtMoney(st.avgOrderCents)}</b>
        </div>
      </div>
      {st.cancelledCount ? <p className="fl-meta">其中已取消 {st.cancelledCount} 单</p> : null}
    </div>
  );
}

export default function Orders() {
  const toast = useToast();
  const ask = useAsk();
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(10);
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [tick, setTick] = useState(0);
  const updateOrder = useCallback((order) => {
    setOrders((rows) => rows.map((row) => row.id === order.id ? order : row));
    setDetail((prev) => prev?.id === order.id ? order : prev);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api
      .get('/orders')
      .then((res) => {
        if (alive) setOrders(res.orders || []);
      })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  const reload = () => {
    setDetail(null);
    setTick((t) => t + 1);
  };

  const cancel = async (order) => {
    if (!await ask({
      title: '确认取消订单？', description: order.restaurantName + ' · ' + order.orderNo, danger: true, confirm: '取消订单',
    })) return;
    try {
      await api.post('/orders/' + order.id + '/cancel');
      toast('订单已取消', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const toggleDetail = useCallback(
    async (order) => {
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
    },
    [detail, toast],
  );

  const applyRefund = async (order) => {
    const answer = await ask({
      title: '申请退款', description: order.restaurantName + ' · ' + fmtMoney(order.totalCents),
      label: '退款原因', placeholder: '请说明需要退款的原因，方便平台审核', confirm: '提交申请',
    });
    if (!answer) return;
    const reason = answer.value;
    try {
      await api.post('/orders/' + order.id + '/refund', { reason });
      toast('退款申请已提交，等待平台审核', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const reportIssue = async (order) => {
    const answer = await ask({
      title: '异常反馈', description: order.restaurantName + ' · ' + order.orderNo, choices: ISSUE_CHOICES,
      label: '问题描述', required: false, placeholder: '请补充具体情况，方便平台处理', confirm: '提交反馈',
    });
    if (!answer) return;
    const { choice: issueType, value: desc } = answer;
    try {
      await api.post('/orders/' + order.id + '/issue', { issueType, description: desc.trim() });
      toast('异常反馈已提交，平台会尽快处理', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const matcher = (FILTERS.find((item) => item[0] === filter) || FILTERS[0])[2];
  const visible = orders.filter(matcher);

  return (
    <>
      <UserTop active="orders" />
      <div className="fl-page fl-page-wide fl-orders-page">
        <div className="fl-page-title">
          <h2>我的订单</h2>
          <div className="fl-actions">
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={reload} disabled={loading}>
              <Icon name="refresh" size={15} />刷新
            </button>
            <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/">
              <Icon name="plus" size={15} />去点餐
            </Link>
          </div>
        </div>

        <MyStats toast={toast} tick={tick} />

      <div className="fl-tabs order-tabs">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={'fl-chip' + (filter === key ? ' is-active' : '')}
            aria-pressed={filter === key}
            onClick={() => { setFilter(key); setLimit(10); setDetail(null); }}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : error ? (
        <Blank title="订单加载失败" text={error} icon="alert">
          <button type="button" className="fl-btn fl-btn-primary" onClick={reload}>重试</button>
        </Blank>
      ) : !visible.length ? (
        <div className="fl-card fl-empty-card">
          <h2>{filter === 'all' ? '还没有订单' : '暂无此类订单'}</h2>
          <p className="fl-muted">挑一家喜欢的饭店，点一份热乎的外卖吧。</p>
          <Link className="fl-btn fl-btn-primary fl-btn-sm" style={{ marginTop: 10 }} to="/">
            去点单
          </Link>
        </div>
      ) : (
        <div className="order-history">
        {visible.slice(0, limit).map((order) => (
          <div key={order.id} className="fl-card fl-order-card">
            <div className="fl-list-head">
              <Link to={'/shops/' + order.restaurantId} className="order-store" state={{ fromList: '/orders' }}>
                <Icon name="store" size={19} /><b>{order.restaurantName}</b><Icon name="chevronRight" size={15} />
              </Link>
              <span className={'fl-tag fl-tag-' + statusTone(order.status)}>{order.status === 'paid' ? '待接单' : order.statusText}</span>
            </div>
            <p className="fl-meta">
              订单号 {order.orderNo} · {order.createdAt}
            </p>
            {ORDER_MAP_STATUSES.includes(order.status) && <DeliveryMap order={order} onUpdate={updateOrder} />}
            <OrderItems items={order.items} />
            <p className="fl-meta">
              {order.payMethodText}
              {order.payMethod !== 'cash' || order.payStatus === 'paid' ? ' · ' + order.payStatusText :
                order.status === 'cancelled' ? '' : order.status === 'delivered' ? ' · 已送达，待结算' : '（送达时付款）'}
            </p>
            {order.rejectReason ? <p className="fl-meta fl-danger">提示：{order.rejectReason}</p> : null}
            <div className="fl-order-foot">
              <span className="fl-order-total">
                {order.payStatus === 'paid' ? '实付' : '订单金额'} <b>{fmtMoney(order.totalCents)}</b>
                <em>
                  含配送费 {fmtMoney(order.deliveryFeeCents)}
                  {order.discountCents > 0 ? ` · 已优惠 ${fmtMoney(order.discountCents)}` : ''}
                </em>
              </span>
              <span className="fl-actions">
                {order.status === 'created' && order.payMethod !== 'cash' ? (
                  <>
                    <Link className="fl-btn fl-btn-primary fl-btn-sm" to={'/pay/' + order.id}>
                      {order.payStatus === 'submitted' ? '查看支付状态' : '去支付'}
                    </Link>
                    {order.payStatus === 'unpaid' ? (
                      <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => cancel(order)}>
                        取消订单
                      </button>
                    ) : null}
                  </>
                ) : null}
                {order.status === 'settled' ? (
                  <Link className="fl-btn fl-btn-primary fl-btn-sm" to={'/review/' + order.id}>
                    去评价
                  </Link>
                ) : null}
                {order.status === 'reviewed' ? (
                  <Link className="fl-btn fl-btn-ghost fl-btn-sm" to={'/review/' + order.id}>
                    修改评价
                  </Link>
                ) : null}
                <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggleDetail(order)}>
                  {detail && detail.id === order.id ? '收起进度' : '查看进度'}
                </button>
                {order.payStatus === 'paid' && ['paid', 'accepted', 'preparing', 'ready', 'delivering', 'delivered', 'settled'].includes(order.status) ? (
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => applyRefund(order)}>
                    申请退款
                  </button>
                ) : null}
                {order.status !== 'cancelled' ? (
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => reportIssue(order)}>
                    异常反馈
                  </button>
                ) : null}
              </span>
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
                {(detail.refunds || []).length ? (
                  <p className="fl-meta">
                    退款申请：
                    {detail.refunds.map((r) => `${r.statusText} ${fmtMoney(r.amountCents)}（${r.reason}）`).join('；')}
                  </p>
                ) : null}
                {(detail.issues || []).length ? (
                  <p className="fl-meta">
                    异常反馈：
                    {detail.issues.map((i) => `${i.issueTypeText}·${i.statusText}`).join('；')}
                  </p>
                ) : null}
                <p className="fl-meta">
                  收货：{detail.contactName} {detail.contactPhone} · {detail.addressText}
                </p>
                {detail.riderName ? (
                  <p className="fl-meta">
                    骑手：{detail.riderName}（{detail.riderPhone}）
                  </p>
                ) : null}
                {detail.review ? (
                  <div className="fl-review-box">
                    <p className="fl-meta">
                      我的评价：商家 {detail.review.restaurantRating} 星
                      {detail.review.riderRating ? ` · 骑手 ${detail.review.riderRating} 星` : ''} · AI 判定：
                      {detail.review.sentimentText}
                    </p>
                    {detail.review.content ? <p className="fl-meta">「{detail.review.content}」</p> : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
        {visible.length > limit && (
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-block" onClick={() => setLimit((v) => v + 10)}>
            加载更多订单（剩余 {visible.length - limit} 单）
          </button>
        )}
        </div>
      )}
      </div>
    </>
  );
}
