import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { fmtMoney } from '../utils';
import { Blank } from './controls';

const DAYS = [7, 30, 90];

function Figures({ stats, admin }) {
  const count = (admin ? stats.reviewCount : stats.ratingCount) || 0;
  const rating = admin ? stats.avgRating : stats.ratingAvg;
  const metrics = [
    [admin ? '平台销售额' : '销售额', fmtMoney(stats.salesCents), 'trend'],
    [admin ? '平台抽成收入' : '商家实收', fmtMoney(admin ? stats.platformIncomeCents : stats.merchantIncomeCents), 'wallet'],
    [admin ? '商家收入合计' : '平台抽成', fmtMoney(admin ? stats.merchantIncomeCents : stats.platformFeeCents), 'money'],
    ['成交订单数', (stats.orderCount || 0) + ' 单', 'clipboard'],
  ];
  const secondary = [
    ['客单价', fmtMoney(stats.avgOrderCents), 'bag'],
    [admin ? '平均评分' : '店铺评分', count ? rating + ' 分' : '暂无', 'star', count + ' 条评价'],
    ...(admin ? [
      ['食客会员', (stats.customerCount || 0) + ' 人', 'users'],
      ['已认证饭店 / 骑手', (stats.restaurantCount || 0) + ' 家 / ' + (stats.riderCount || 0) + ' 人', 'store'],
    ] : []),
  ];
  return (
    <>
      <div className="figures">
        {metrics.map(([label, value, icon]) => (
          <section key={label}>
            <div>{label}<i><Icon name={icon} size={20} /></i></div>
            <strong>{value}</strong>
          </section>
        ))}
      </div>
      <div className="small-figures">
        {secondary.map(([label, value, icon, hint]) => (
          <section key={label}>
            <Icon name={icon} size={17} />
            <div><span>{label}</span><b>{value}</b>{hint && <small>{hint}</small>}</div>
          </section>
        ))}
      </div>
    </>
  );
}

// 刻度采用整数（分或单），数值按实际日期映射，不使用平滑曲线插入额外的峰值。
function tickSize(maximum) {
  const raw = Math.max(1, maximum / 4);
  const base = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((unit) => Math.ceil(unit * base)).find((n) => n >= raw);
}

function Trend({ data, orders }) {
  const [selected, setSelected] = useState(null);
  const [width, setWidth] = useState(550);
  const box = useRef(null);
  const gradient = useId().replaceAll(':', '');
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(entry.contentRect.width);
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const format = orders ? (amount) => amount + ' 单' : fmtMoney;
  const values = data.map((item) => Number(orders ? item.orderCount : item.salesCents) || 0);
  const max = Math.max(...values, 0);
  const step = tickSize(max);
  const peak = values.indexOf(max);
  const index = Math.min(selected ?? peak, data.length - 1);
  const label = (value) => orders ? value : Number((value / 100).toFixed(2));
  const left = Math.max(32, String(label(step * 4)).length * 8 + 12);
  const length = Math.max(40, width - left - 20);
  const height = width > 455 ? 220 : 178;
  const x = (i) => left + (data.length > 1 ? length * i / (data.length - 1) : length / 2);
  const y = (value) => height + 15 - value * height / (step * 4);
  const points = values.map((value, i) => x(i) + ',' + y(value)).join(' ');
  const dates = Math.min(data.length, Math.max(2, Math.min(7, Math.floor(length / 64) + 1)));
  const navigate = (event) => {
    const keys = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: data.length - 1 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    setSelected(Math.max(0, Math.min(data.length - 1, keys[event.key])));
  };
  const point = (event) => {
    const offset = event.clientX - box.current.getBoundingClientRect().left - left;
    setSelected(Math.round(Math.max(0, Math.min(1, offset / length)) * (data.length - 1)));
  };
  return (
    <div className="trend-area" ref={box}>
      {!data.length ? <p className="fl-muted">暂无趋势数据</p> : (
        <>
          <div className="trend-readout">
            <span>{selected === null && max > 0 ? '峰值' : '日期'} · {data[index].date}</span>
            <strong>{format(values[index])}</strong>
          </div>
          <div role="slider" tabIndex={0} aria-label={orders ? '每日订单量' : '每日销售额（元）'}
            aria-valuemin={0} aria-valuemax={data.length - 1} aria-valuenow={index}
            aria-valuetext={data[index].date + ' ' + format(values[index])}
            onKeyDown={navigate} onPointerDown={point} onPointerMove={point}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setSelected(null); }}
            onBlur={() => setSelected(null)}>
            <svg aria-hidden="true" width="100%" height={height + 50} viewBox={'0 0 ' + width + ' ' + (height + 50)}>
              {[0, 1, 2, 3, 4].map((tick) => (
                <g key={tick}>
                  <line x1={left} y1={y(tick * step)} x2={left + length} y2={y(tick * step)} stroke="var(--stroke)" strokeDasharray={tick ? '4 5' : undefined} />
                  <text x={left - 10} y={y(tick * step) + 4} textAnchor="end">{label(tick * step)}</text>
                </g>
              ))}
              <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="var(--accent)" stopOpacity=".26" />
                  <stop offset="1" stopColor="var(--accent)" stopOpacity=".015" />
                </linearGradient>
              </defs>
              <polygon points={x(0) + ',' + y(0) + ' ' + points + ' ' + x(data.length - 1) + ',' + y(0)} fill={'url(#' + gradient + ')'} />
              <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="2.8" strokeLinejoin="round" />
              {values.length < 15 && values.map((value, i) => (
                <circle key={i} cx={x(i)} cy={y(value)} r="3.3" fill="white" stroke="var(--accent)" strokeWidth="2" />
              ))}
              <line x1={x(index)} x2={x(index)} y1={y(values[index])} y2={y(0)} stroke="var(--accent)" strokeDasharray="3 3" opacity=".65" />
              <circle cx={x(index)} cy={y(values[index])} r="10" fill="var(--accent)" opacity=".16" />
              <circle cx={x(index)} cy={y(values[index])} r="5" fill="var(--accent)" stroke="white" strokeWidth="2" />
              {Array.from({ length: dates }, (_, i) => {
                const at = dates === 1 ? 0 : Math.round(i * (data.length - 1) / (dates - 1));
                return <text key={i} x={x(at)} y={height + 40} textAnchor="middle">{data[at].date.slice(5)}</text>;
              })}
            </svg>
          </div>
          {max === 0 && <p className="fl-muted">所选日期内暂无成交</p>}
        </>
      )}
    </div>
  );
}

function Ranking({ rows, admin }) {
  const key = admin ? 'salesCents' : 'quantity';
  const maximum = Math.max(1, ...rows.map((row) => row[key]));
  return (
    <section className="report-card ranks">
      <header><h2>{admin ? '门店销售排行' : '热销菜品排行'}</h2><span>TOP 10</span></header>
      {!rows.length && <p className="fl-muted">所选日期内暂无成交</p>}
      <div className="rankings">
        {rows.map((row, i) => (
          <details key={row.restaurantId ?? row.dishName}>
            <summary>
              <i>{i + 1}</i>
              <div>
                <span>{admin ? row.name : row.dishName}</span>
                <div><i style={{ width: row[key] / maximum * 100 + '%' }} /></div>
              </div>
              <b>{admin ? fmtMoney(row.salesCents) : row.quantity + ' 份'}</b>
              <Icon name="chevronDown" size={15} />
            </summary>
            <p>{row.orderCount} 单 · {admin ?
              '平台抽成 ' + fmtMoney(row.platformFeeCents) + ' · 商家收入 ' + fmtMoney(row.merchantIncomeCents)
              : '小计 ' + fmtMoney(row.salesCents)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export default function Insights({ role }) {
  const admin = role === 'admin';
  const [days, setDays] = useState(7);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [custom, setCustom] = useState(null);
  const [orders, setOrders] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (custom) {
      if (custom.from) params.set('dateFrom', custom.from);
      if (custom.to) params.set('dateTo', custom.to);
    } else params.set('days', String(days));

    api.get('/' + role + '/stats?' + params).then((res) => {
      if (live) setData(res.stats);
    }).catch((err) => {
      if (live) setError(err.message);
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [role, days, custom, tick]);

  const apply = (event) => {
    event.preventDefault();
    if (!draft.from && !draft.to) return setValidation('请选择开始或结束日期');
    if (draft.from && draft.to && draft.from > draft.to) return setValidation('开始日期不能晚于结束日期');
    setValidation('');
    setCustom({ ...draft });
  };
  const reload = () => setTick((v) => v + 1);
  const statuses = (data?.statusCounts || []).filter((row) => row.count > 0);
  return (
    <div className="insights">
      <div className="stats-filters">
        <div className="preset-range">
          {DAYS.map((n) => (
            <button type="button" key={n} aria-pressed={!custom && days === n} onClick={() => {
              setCustom(null); setDraft({ from: '', to: '' }); setDays(n); setValidation('');
            }}>近 {n} 天</button>
          ))}
        </div>
        <form onSubmit={apply}>
          <input type="date" className="fl-input" aria-label="开始日期" value={draft.from}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          <span>至</span>
          <input type="date" className="fl-input" aria-label="结束日期" value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          <button type="submit" className="fl-btn fl-btn-primary fl-btn-sm">查询</button>
        </form>
        <button className="fl-btn fl-btn-ghost fl-btn-sm" type="button" onClick={reload} disabled={loading}>
          <Icon name="refresh" size={15} />刷新
        </button>
      </div>
      {validation && <p role="alert" className="fl-danger">{validation}</p>}
      {error ? (
        <Blank icon="alert" title="无法获取统计" text={error}>
          <button type="button" className="fl-btn fl-btn-ghost" onClick={reload}>重新加载</button>
        </Blank>
      ) : !data || loading ? <div className="fl-loading" role="status">正在加载报表…</div> : (
        <>
          {data.range?.from && <p className="report-note">
            {data.range.from} 至 {data.range.to} · 共 {data.range.days} 天
            <span>销售额及成交订单按下单日期统计，仅含已结算、已评价订单</span>
          </p>}
          <Figures stats={data} admin={admin} />
          <div className="reports">
            <section className="report-card">
              <header>
                <h2>每日趋势</h2>
                <div className="preset-range">
                  <button type="button" aria-pressed={!orders} onClick={() => setOrders(false)}>销售额</button>
                  <button type="button" aria-pressed={orders} onClick={() => setOrders(true)}>订单数</button>
                </div>
              </header>
              <Trend key={String(orders)} data={data.revenueTrend || []} orders={orders} />
            </section>
            <Ranking rows={(admin ? data.topRestaurants : data.topDishes) || []} admin={admin} />
          </div>
          {!admin && (
            <section className="report-card status-report">
              <h2>订单状态分布</h2>
              {statuses.length ? <div>{statuses.map((row) => (
                <span key={row.status}>{row.label} <b>{row.count} 单</b></span>
              ))}</div> : <p className="fl-muted">所选时间段内暂无订单。</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
