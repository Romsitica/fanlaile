import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useToast } from '../ui';
import { fmtMoney } from '../utils';

function Stars({ value, onChange }) {
  return (
    <div className="fl-stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={'fl-star' + (n <= value ? ' is-on' : '')}
          onClick={() => onChange(n)}
          aria-label={n + ' 星'}
        >
          ★
        </button>
      ))}
      <span className="fl-star-text">{value} 星</span>
    </div>
  );
}

export default function Review() {
  const { orderId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [existing, setExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ restaurantRating: 5, riderRating: 5, content: '' });

  useEffect(() => {
    api
      .get('/orders/' + orderId)
      .then((res) => {
        const data = res.order;
        setOrder(data);
        if (data.review) {
          setExisting(true);
          setForm({
            restaurantRating: data.review.restaurantRating,
            riderRating: data.review.riderRating || 5,
            content: data.review.content || '',
          });
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [orderId]);

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        restaurantRating: form.restaurantRating,
        content: form.content.trim(),
      };
      if (order.riderId) payload.riderRating = form.riderRating;
      const res = await api.post('/orders/' + orderId + '/review', payload);
      toast(
        res.review.sentimentText === '好评'
          ? '评价成功，AI 判定为好评'
          : '评价成功，AI 判定为' + res.review.sentimentText,
        'ok',
      );
      nav('/orders', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('确定删除这条评价吗？删除后订单回到「已结算」，可重新评价')) return;
    try {
      await api.post('/orders/' + orderId + '/review/delete');
      toast('评价已删除', 'ok');
      nav('/orders', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  if (loading) {
    return (
      <div className="fl-page fl-page-narrow">
        <p className="fl-muted">加载中…</p>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="fl-page fl-page-narrow">
        <div className="fl-card">
          <h2>订单无法打开</h2>
          <p className="fl-muted">{error || '订单不存在'}</p>
          <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 12 }} to="/orders">
            查看我的订单
          </Link>
        </div>
      </div>
    );
  }

  const canReview = ['settled', 'reviewed'].includes(order.status);

  return (
    <div className="fl-page fl-page-narrow">
      <Link className="fl-back" to="/orders">
        ← 我的订单
      </Link>
      <div className="fl-head">
        <h1>{existing ? '修改评价' : '评价订单'}</h1>
        <p>
          {order.restaurantName} · 订单号 {order.orderNo} · 实付 {fmtMoney(order.totalCents)}
        </p>
      </div>

      {!canReview ? (
        <div className="fl-card">
          <h2>暂不可评价</h2>
          <p className="fl-muted">订单送达并完成支付结算后才能评价。</p>
          <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 12 }} to="/orders">
            返回我的订单
          </Link>
        </div>
      ) : (
        <form className="fl-card fl-form" onSubmit={submit}>
          <label className="fl-field">
            <span className="fl-label">菜品与商家评分</span>
            <Stars
              value={form.restaurantRating}
              onChange={(v) => setForm((f) => ({ ...f, restaurantRating: v }))}
            />
          </label>
          {order.riderId ? (
            <label className="fl-field">
              <span className="fl-label">骑手服务评分（骑手：{order.riderName}）</span>
              <Stars
                value={form.riderRating}
                onChange={(v) => setForm((f) => ({ ...f, riderRating: v }))}
              />
            </label>
          ) : null}
          <label className="fl-field">
            <span className="fl-label">文字评价（选填）</span>
            <textarea
              className="fl-input fl-textarea"
              rows={4}
              maxLength={500}
              value={form.content}
              onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
              placeholder="说说口味、分量、包装、配送速度和服务等"
            />
          </label>
          <p className="fl-hint">提交后系统会自动做情感分析与方面提取，结果用于商家改进；提交后可修改或删除。</p>
          <button className="fl-btn fl-btn-primary fl-btn-block" type="submit" disabled={saving}>
            {saving ? '提交中…' : existing ? '保存修改' : '提交评价'}
          </button>
          {existing ? (
            <div className="fl-actions" style={{ marginTop: 10 }}>
              <button type="button" className="fl-btn fl-btn-ghost fl-danger" onClick={remove}>
                删除评价
              </button>
            </div>
          ) : null}
        </form>
      )}
    </div>
  );
}
