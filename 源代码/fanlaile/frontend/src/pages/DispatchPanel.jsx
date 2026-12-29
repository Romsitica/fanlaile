import { useEffect, useState } from 'react';
import { api } from '../api';
import MapView from '../components/MapView';
import { Icon } from '../icons';
import { Blank } from '../design/controls';
import { useAsk } from '../design/ActionDialog';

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

export default function DispatchPanel({ toast }) {
  const [view, setView] = useState('pending');
  const [evalError, setEvalError] = useState(false);
  const [stale, setStale] = useState(false);
  const ask = useAsk();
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
        if (alive) {
          setAdvice(res.advice || null);
          setStale(false);
        }
      })
      .catch(() => { if (alive) setStale(true); })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  useEffect(() => {
    if (view !== 'evaluation') return;
    let alive = true;
    setEvalError(false);
    api
      .get('/admin/delivery/evaluation?days=' + evalDays)
      .then((res) => {
        if (alive) setEvaluation(res.evaluation || null);
      })
      .catch(() => { if (alive) setEvalError(true); });
    return () => {
      alive = false;
    };
  }, [evalDays, tick, view]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && !document.querySelector('dialog[open]')) setTick((t) => t + 1);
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
        <Blank title="暂无调度数据" text="暂时无法获取配送信息，请稍后重试。" icon="route">
          <button type="button" className="fl-btn fl-btn-ghost" onClick={() => setTick((n) => n + 1)}>重新加载</button>
        </Blank>
      </section>
    );
  }

  const capacity = advice.capacity || {};
  const alerts = advice.alerts || [];
  const reassign = advice.reassignSuggestions || [];
  const pending = advice.pendingOrders || [];
  const routes = advice.routes || [];
  // 按路线合计订单而非有任务的骑手人数，避免一名骑手持有多单时少计。
  const inTransit = routes.reduce((sum, r) => sum + (r.activeCount || 0), 0);

  const assignRider = async (order, rider) => {
    const key = order.orderId + '-' + rider.riderId;
    if (busyKey || !await ask({
      title: '确认指派骑手？', description: order.orderNo + ' · ' + order.restaurantName + '，将由 ' + rider.name + ' 配送。', confirm: '确认指派',
    })) return;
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
    if (busyKey || !await ask({
      title: '确认改派骑手？', description: '订单 ' + orderNo + ' 将转交给 ' + riderName + ' 配送，请先与原骑手核对取餐情况。', confirm: '确认改派',
    })) return;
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
        <div className="fleet-sync" role="status">
          <i className={stale ? 'is-stale' : ''} />
          {stale ? '更新失败，当前为上次数据' : '每 20 秒更新'}
          <time>{advice.generatedAt?.slice(-8)}</time>
        </div>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          <Icon name="refresh" size={15} /> 刷新调度
        </button>
      </div>

      <div className="fleet-totals">
        {[
          ['bike', '在线骑手', (capacity.onlineRiderCount || 0) + ' / ' + (capacity.riderCount || 0)],
          ['truck', '在手配送单', inTransit + ' 单'],
          ['bag', '待派单', pending.length + ' 单'],
          ['alert', '预警与超时', alerts.length + ' 单'],
        ].map(([icon, label, value]) => (
          <div key={icon}><i><Icon name={icon} size={20} /></i><span>{label}</span><b>{value}</b></div>
        ))}
      </div>

      <div className={'fl-dispatch-banner' + (capacity.shortage ? ' is-warn' : '')}>
        <b>
          <Icon name={capacity.shortage ? 'alert' : 'check'} size={16} />
          {capacity.shortage ? '运力不足' : '运力正常'}

        </b>
        {(capacity.tips || []).map((tip, idx) => (
          <p key={idx} className="fl-meta">
            · {tip}
          </p>
        ))}
      </div>

      <div className="fl-dispatch-map-card">
        <div className="fl-list-head">
          <b>
            <Icon name="mapPin" size={17} /> 配送地图
          </b>
          <span className="fl-meta">共 {routes.length} 条配送路线</span>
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
            <i className="fl-lg fleet-line" /> 规划路线
          </span>
        </div>
      </div>

      <nav className="dispatch-switch" aria-label="调度任务">
        {[
          ['pending', '待派单', pending.length], ['alerts', '预警', alerts.length],
          ['routes', '路线', routes.length], ['evaluation', '预测评估'],
        ].map(([key, label, count]) => (
          <button type="button" key={key} onClick={() => setView(key)} aria-pressed={view === key}>
            {label}{count != null && <b>{count}</b>}
          </button>
        ))}
      </nav>
      {view === 'pending' && <div className="dispatch-feed dispatch-pending">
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
              {!po.recommendedRiders?.length && <p className="fl-meta">暂无可指派骑手，请先核对骑手审核与在线状态。</p>}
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
                      disabled={!!busyKey || stale}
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
      </div>}
      {view === 'alerts' && <div className="dispatch-feed dispatch-alerts">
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
                      disabled={!!busyKey || stale}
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
      </div>}
      {view === 'routes' && <div className="dispatch-feed dispatch-routes">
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
      </div>}
      {view === 'evaluation' && <div className="dispatch-feed dispatch-evaluation">
      <h3 className="fl-sub-title">预测误差评估与模型指标</h3>
      <div className="fl-eval-head">
        <span className="fl-meta">评估区间：</span>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            className={'fl-chip' + (evalDays === d ? ' is-active' : '')}
            aria-pressed={evalDays === d}
            onClick={() => { if (d !== evalDays) { setEvaluation(null); setEvalDays(d); } }}
          >
            近 {d} 天
          </button>
        ))}
      </div>
      {evalError ? (
        <p className="fl-muted">评估暂不可用，请刷新重试。</p>
      ) : !evaluation ? (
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
      </div>}
    </section>
  );
}
