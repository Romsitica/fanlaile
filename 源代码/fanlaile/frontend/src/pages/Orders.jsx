import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';

const FILTERS = [
  ['all', '全部', () => true],
  ['unpaid', '待支付', (o) => o.status === 'created'],
  ['active', '进行中', (o) => ['paid', 'accepted', 'preparing', 'ready', 'delivering'].includes(o.status)],
  ['done', '已完成', (o) => ['delivered', 'settled', 'reviewed'].includes(o.status)],
  ['cancelled', '已取消', (o) => o.status === 'cancelled'],
];

const ISSUE_PROMPT =
  '请输入异常类型序号：\n1 配送超时\n2 商家缺货\n3 餐品洒漏\n4 骑手异常\n5 其他';
const ISSUE_MAP = {
  '1': 'timeout',
  '2': 'out_of_stock',
  '3': 'spilled',
  '4': 'rider_abnormal',
  '5': 'other',
};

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
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/orders')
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
  }, [tick, toast]);

  const reload = () => setTick((t) => t + 1);

  const cancel = async (order) => {
    if (!window.confirm('确定取消订单 ' + order.orderNo + ' 吗？')) return;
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
    const input = window.prompt('请输入退款原因');
    if (input === null) return;
    const reason = input.trim();
    if (!reason) return toast('请填写退款原因', 'error');
    try {
      await api.post('/orders/' + order.id + '/refund', { reason });
      toast('退款申请已提交，等待平台审核', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const reportIssue = async (order) => {
    const choice = window.prompt(ISSUE_PROMPT, '1');
    if (choice === null) return;
    const issueType = ISSUE_MAP[choice.trim()];
    if (!issueType) return toast('请输入 1-5 的序号', 'error');
    const desc = window.prompt('请简单描述问题（选填）') || '';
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
          <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/">
            <Icon name="plus" size={15} /> 去点单
          </Link>
        </div>

        <MyStats toast={toast} tick={tick} />

      <div className="fl-tabs">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={'fl-chip' + (filter === key ? ' is-active' : '')}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !visible.length ? (
        <div className="fl-card fl-empty-card">
          <h2>还没有订单</h2>
          <p className="fl-muted">挑一家喜欢的饭店，点一份热乎的外卖吧。</p>
          <Link className="fl-btn fl-btn-primary fl-btn-sm" style={{ marginTop: 10 }} to="/">
            去点单
          </Link>
        </div>
      ) : (
        visible.map((order) => (
          <div key={order.id} className="fl-card fl-order-card">
            <div className="fl-list-head">
              <b>{order.restaurantName}</b>
              <span className={'fl-tag fl-tag-' + statusTone(order.status)}>{order.statusText}</span>
            </div>
            <p className="fl-meta">
              订单号 {order.orderNo} · {order.createdAt}
            </p>
            <div className="fl-order-items">
              {(order.items || []).map((item) => (
                <span key={item.id} className="fl-order-item">
                  {item.dishName} ×{item.quantity}
                </span>
              ))}
            </div>
            <p className="fl-meta">
              {order.payMethodText}
              {order.payMethod !== 'cash' ? ` · ${order.payStatusText}` : '（送达时付款）'}
            </p>
            {order.rejectReason ? <p className="fl-meta fl-danger">提示：{order.rejectReason}</p> : null}
            <div className="fl-order-foot">
              <span className="fl-order-total">
                实付 <b>{fmtMoney(order.totalCents)}</b>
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
                {['paid', 'accepted', 'preparing', 'ready', 'delivering', 'delivered', 'settled'].includes(order.status) ? (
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
        ))
      )}
      </div>
    </>
  );
}
