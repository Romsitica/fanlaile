import { useEffect, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { fmtMoney } from '../utils';
import { useAsk } from '../design/ActionDialog';
import { Blank, OrderItems } from '../design/controls';

const STAGES = [
  ['new', '待接单', ['paid'], 'bell'],
  ['kitchen', '待备餐 / 备餐中', ['accepted', 'preparing'], 'utensils', '备餐'],
  ['ready', '待取餐', ['ready'], 'bag'],
  ['delivering', '配送中', ['delivering'], 'bike'],
];
const FILTERS = [
  ['all', '全部订单', null],
  ['active', '进行中', ['accepted', 'preparing', 'ready', 'delivering']],
  ['done', '已完成', ['delivered', 'settled', 'reviewed']],
  ['cancelled', '已取消', ['cancelled']],
];
const ACTIONS = {
  paid: ['accept', '接单'],
  accepted: ['prepare', '开始备餐'],
  preparing: ['ready', '备餐完成'],
};

const ISSUE_TYPES = [
  ['out_of_stock', '商家缺货'],
  ['timeout', '配送超时'],
  ['spilled', '餐品洒漏'],
  ['rider_abnormal', '骑手异常'],
  ['other', '其他异常'],
];

function Timeline({ order }) {
  return (
    <div className="fl-timeline">
      {(order.events || []).map((ev) => (
        <div key={ev.id} className="fl-timeline-item">
          <span className="fl-timeline-dot" />
          <div>
            <b>{ev.action}</b>
            <em>
              {ev.actorName || '系统'}
              {ev.fromStatus && ev.toStatus && ev.fromStatus !== ev.toStatus ? ' · 状态已变更' : ''} · {ev.createdAt}
            </em>
            {ev.note ? <p className="fl-meta">{ev.note}</p> : null}
          </div>
        </div>
      ))}
      {!order.events || !order.events.length ? <p className="fl-muted">暂无流转记录</p> : null}
    </div>
  );
}

export default function MerchantOrders({ toast }) {
  const ask = useAsk();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('new');
  const [keyword, setKeyword] = useState('');
  const [limit, setLimit] = useState(10);
  const [tick, setTick] = useState(0);
  const [detail, setDetail] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    api.get('/orders').then((res) => {
      if (live) setOrders(res.orders || []);
    }).catch((err) => {
      if (live) setError(err.message);
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [tick]);

  // 接单台停留时静默刷新；搜索、操作、查看进度期间不移动当前票据。
  useEffect(() => {
    if (loading || error || pending || detail || keyword || !['new', 'kitchen', 'ready', 'delivering'].includes(filter)) return;
    let live = true;
    let timer;
    const poll = async () => {
      try {
        if (document.hidden || document.querySelector('dialog[open]') || window.scrollY > 40) return;
        const res = await api.get('/orders');
        if (live && !document.querySelector('dialog[open]') && window.scrollY <= 40) setOrders(res.orders || []);
      } catch {
        // 网络抖动保留上一批订单，手动刷新仍可查看错误详情。
      } finally {
        if (live) timer = setTimeout(poll, 30000);
      }
    };
    timer = setTimeout(poll, 30000);
    return () => { live = false; clearTimeout(timer); };
  }, [filter, keyword, loading, error, detail, pending]);

  const reload = () => {
    setDetail(null);
    setTick((v) => v + 1);
  };
  const select = (key) => {
    setFilter(key);
    setLimit(10);
    setDetail(null);
  };

  const act = async (order, action) => {
    if (pending) return;
    let note = '';
    if (action === 'cancel') {
      const answer = await ask({
        title: '确认取消订单？', description: order.orderNo, label: '取消原因',
        placeholder: '请说明取消原因', confirm: '取消订单', danger: true, maxLength: 128,
      });
      if (!answer) return;
      note = answer.value;
    }
    setPending(true);
    try {
      await api.post('/merchant/orders/' + order.id + '/status', { action, note });
      toast({ accept: '已接单，请及时备餐', prepare: '已开始备餐', ready: '备餐完成，等待取餐', cancel: '已取消订单' }[action], 'ok');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setPending(false);
    }
  };

  const toggleDetail = async (order) => {
    if (detail?.id === order.id) return setDetail(null);
    try {
      const res = await api.get('/orders/' + order.id);
      setDetail(res.order);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const submitIssue = async (order) => {
    const answer = await ask({
      title: '提报异常', description: order.orderNo, label: '异常说明',
      choices: ISSUE_TYPES, maxLength: 120, confirm: '提交异常',
    });
    if (!answer) return;
    try {
      await api.post('/orders/' + order.id + '/issue', { issueType: answer.choice, description: answer.value });
      toast('异常已提报，等待平台处理', 'ok');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const [, label, statuses] = [...STAGES, ...FILTERS].find(([key]) => key === filter);
  const query = keyword.toLowerCase().trim();
  const visible = orders.filter((order) => {
    if (statuses && !statuses.includes(order.status)) return false;
    if (!query) return true;
    return [order.orderNo, order.contactName, order.contactPhone, ...(order.items || []).map((item) => item.dishName)]
      .some((item) => item?.toLowerCase().includes(query));
  });

  return (
    <div className="kitchen">
      <nav className="kitchen-queue" aria-label="处理阶段">
        {STAGES.map(([key, name, values, icon, short]) => {
          const count = orders.filter((o) => values.includes(o.status)).length;
          return <button type="button" key={key} aria-pressed={filter === key} onClick={() => select(key)}>
            <i><Icon name={icon} size={23} /></i>
            <div>
              <span className={short ? 'queue-full' : undefined}>{name}</span>
              {short && <span className="queue-short">{short}</span>}
              <strong data-digits={String(count).length}>{loading || error ? '—' : count}</strong>
            </div>
          </button>;
        })}
      </nav>
      <div className="kitchen-filters">
        <div>
          {FILTERS.map(([key, name]) => (
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => select(key)}>{name}</button>
          ))}
        </div>
        <label>
          <Icon name="search" size={16} />
          <input type="search" placeholder="单号 / 顾客 / 手机号 / 菜品" aria-label="在当前列表搜索"
            value={keyword} onChange={(e) => { setKeyword(e.target.value); setLimit(10); }} />
        </label>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={reload} disabled={loading}>
          <Icon name="refresh" size={15} />刷新
        </button>
      </div>
      <div className="kitchen-title" aria-live="polite">
        <h2>{label}{!loading && !error && <span>{visible.length} 单</span>}</h2>
        <small>最近 {orders.length} 笔订单内筛选</small>
      </div>
      {loading ? (
        <p className="fl-loading" role="status">正在读取订单…</p>
      ) : error ? (
        <Blank title="订单加载失败" icon="alert" text={error}>
          <button className="fl-btn fl-btn-primary" onClick={reload}>重新加载</button>
        </Blank>
      ) : !visible.length ? (
        <Blank icon="clipboard" title={query ? '没有匹配的订单' : '当前状态下暂无订单'}
          text={query ? '试试订单号后四位，或切换订单状态。' : '可切换上方处理阶段，或查看全部订单。'}>
          <button className="fl-btn fl-btn-ghost" type="button" onClick={() => { setKeyword(''); select('all'); }}>查看全部订单</button>
        </Blank>
      ) : (
        <section className="kitchen-tickets">
          {visible.slice(0, limit).map((order) => {
            const action = ACTIONS[order.status];
            const canCancel = action || order.status === 'ready';
            return (
              <article className="kitchen-order" key={order.id}>
                <header>
                  <div>
                    <strong>#{order.orderNo.slice(-4)}</strong>
                    <span>{order.status === 'paid' ? '待接单' : order.statusText}</span>
                    {order.acceptTimeout && <b>接单超时</b>}
                  </div>
                  <time>{order.createdAt}</time>
                </header>
                <p className="ticket-number">{order.orderNo}</p>
                <OrderItems items={order.items} />
                <div className="ticket-contact">
                  <p><Icon name="user" size={15} />{order.contactName}
                    <a href={'tel:' + order.contactPhone}>{order.contactPhone}</a>
                  </p>
                  <p><Icon name="mapPin" size={15} />{order.addressText}</p>
                </div>
                {order.note && <p className="ticket-note"><b>备注</b>{order.note}</p>}
                {order.rejectReason && <p className="fl-danger">原因：{order.rejectReason}</p>}
                <div className="ticket-total">
                  <span>{order.payMethodText}{order.payMethod !== 'cash' && ' · ' + order.payStatusText}</span>
                  <strong>{fmtMoney(order.totalCents)}</strong>
                </div>
                <footer>
                  {canCancel && <button type="button" disabled={pending} className="ticket-cancel" onClick={() => act(order, 'cancel')}>取消订单</button>}
                  <button type="button" onClick={() => toggleDetail(order)}>{detail?.id === order.id ? '收起进度' : '查看进度'}</button>
                  {order.status !== 'cancelled' && <button type="button" onClick={() => submitIssue(order)}>提报异常</button>}
                  {action && (
                    <button type="button" disabled={pending} className="fl-btn fl-btn-primary" onClick={() => act(order, action[0])}>
                      {action[1]}<Icon name="arrow" size={16} />
                    </button>
                  )}
                </footer>
            {detail && detail.id === order.id ? (
              <div className="fl-detail-box">
                <Timeline order={detail} />
                {(detail.refunds || []).length ? (
                  <p className="fl-meta">
                    退款：
                    {detail.refunds.map((r) => `${r.statusText} ${fmtMoney(r.amountCents)}（${r.reason}）`).join('；')}
                  </p>
                ) : null}
                {(detail.issues || []).length ? (
                  <p className="fl-meta">
                    异常：
                    {detail.issues.map((i) => `${i.issueTypeText}·${i.statusText}`).join('；')}
                  </p>
                ) : null}
              </div>
            ) : null}

              </article>
            );
          })}
        </section>
      )}
      {visible.length > limit && !error && !loading &&
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-block" onClick={() => setLimit((n) => n + 10)}>加载更多订单</button>}
    </div>
  );
}
