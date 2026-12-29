import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, uploadFile } from '../api';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { useAsk } from '../design/ActionDialog';

export default function Pay() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const ask = useAsk();
  const [order, setOrder] = useState(null);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  const [note, setNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showProofForm, setShowProofForm] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/orders/' + id);
      setOrder(res.order);
      // 兼容切换到自动确认前的历史凭证，避免覆盖旧凭证或引导重复转账。
      if (res.order.payStatus === 'submitted') {
        setNote(res.order.payNote || '');
        setProofUrl(res.order.payProofUrl || '');
      }
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
    api
      .get('/config')
      .then((res) => setConfig(res.config))
      .catch(() => {});
  }, [load]);

  useEffect(() => {
    QRCode.toDataURL(window.location.href, { width: 180, margin: 1 })
      .then(setQr)
      .catch(() => {});
  }, [id]);

  const uploadProof = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadFile(file);
      setProofUrl(url);
      toast('凭证截图已上传', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const submitProof = async () => {
    if (busy || uploading) return;
    if (!await ask({
      title: '确认已成功转账？',
      description: '请核实已向收款方转账 ' + fmtMoney(order.totalCents) + '。确认后系统会直接将此单标记为已支付，不会再次扣款。',
      confirm: '已转账，确认支付',
    })) return;
    setBusy(true);
    try {
      await api.post('/orders/' + id + '/pay-proof', { payNote: note.trim(), proofUrl });
      toast('已确认支付，订单状态已更新', 'ok');
      setShowProofForm(false);
      await load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async () => {
    if (!await ask({ title: '确认取消订单？', description: '取消后将释放本单占用的库存。', danger: true, confirm: '取消订单' })) return;
    try {
      await api.post('/orders/' + id + '/cancel');
      toast('订单已取消', 'ok');
      nav('/orders', { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  if (loading) {
    return (
      <>
        <UserTop />
        <div className="fl-page fl-page-narrow">
          <div className="fl-card fl-loading-card">
            <Icon name="clock" size={20} />
            <span>正在加载订单…</span>
          </div>
        </div>
      </>
    );
  }

  if (error || !order) {
    return (
      <>
        <UserTop />
        <div className="fl-page fl-page-narrow">
          <div className="fl-card fl-empty-v2">
            <h2>订单无法打开</h2>
            <p className="fl-muted">{error || '订单不存在'}</p>
            <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 12 }} to="/orders">
              查看我的订单
            </Link>
          </div>
        </div>
      </>
    );
  }

  const cancelled = order.status === 'cancelled';
  const paid = order.payStatus === 'paid';
  const previousProof = order.payStatus === 'submitted';
  const isCash = order.payMethod === 'cash';
  const qrData = order.payQr || {};
  const useAlipayQr = order.payMethod === 'alipay_qr';
  const qrImage = useAlipayQr
    ? qrData.alipayQr || config?.payAlipayQr
    : qrData.wechatQr || config?.payWechatQr;
  const qrSource = useAlipayQr ? qrData.alipaySource : qrData.wechatSource;

  return (
    <>
      <UserTop active="orders" />
      <div className="fl-page fl-page-narrow payment-screen">
        <Link className="fl-back" to="/orders">
          <Icon name="arrowLeft" size={15} /> 我的订单
        </Link>
      <div className="fl-head">
        <h1>订单支付</h1>
        <p>
          {order.restaurantName} · 订单号 {order.orderNo}
        </p>
      </div>

      <section className="fl-card fl-pay-card">
        <p className="fl-pay-amount-label">{cancelled ? '订单已取消' : paid ? '已付金额' : previousProof ? '待确认金额' : '应付金额'}</p>
        <p className="fl-pay-amount">{fmtMoney(order.totalCents)}</p>
        <p className="fl-muted">
          支付方式：{order.payMethodText} · 状态：{order.status === 'paid' ? '待接单' : order.statusText}
          {isCash ? '' : ` / ${order.payStatusText}`}
        </p>
      </section>

      {order.rejectReason ? (
        <div className="fl-card fl-alert-danger">
          <b>平台反馈：</b>
          {order.rejectReason}
        </div>
      ) : null}

      {cancelled ? (
        <section className="fl-card">
          <h3 className="fl-sub-title">此订单已取消，无需继续支付</h3>
          <p className="fl-muted">如已转账，请在订单进度中查看处理情况或联系客服。</p>
          <Link className="fl-btn fl-btn-primary fl-btn-block" to="/orders">查看我的订单</Link>
        </section>
      ) : paid || isCash ? (
        <section className="fl-card">
          <h3 className="fl-sub-title">{isCash ? '货到付款订单' : '支付已确认'}</h3>
          <p className="fl-muted">
            {isCash
              ? paid || order.status === 'delivered' ? '本单已送达，无需在此页面付款。' : '送达时向骑手或商家支付即可，无需在此页面付款。'
              : '订单已标记为已支付，请在我的订单中查看最新进度。'}
          </p>
          <Link className="fl-btn fl-btn-primary fl-btn-block" style={{ marginTop: 12 }} to="/orders">
            查看我的订单
          </Link>
        </section>
      ) : (
        <>
          <section className="fl-card">
            <div className="fl-list-head">
              <h3 className="fl-sub-title" style={{ margin: 0 }}>
                {previousProof ? '已提交过凭证，请勿重复付款' : '扫码转账'}
              </h3>
              {qrSource && !previousProof ? (
                <span className="fl-tag fl-tag-approved">
                  {qrSource === 'merchant' ? '本店收款码' : '平台收款码'}
                </span>
              ) : null}
            </div>
            {previousProof ? (
              <p className="fl-hint">请核对原转账记录，若转账成功可在下方确认支付。如有疑问，请联系客服。</p>
            ) : (
            <div className="fl-qr-wrap">
              {qrImage ? (
                <img className="fl-qr-img" src={qrImage} alt={order.payMethodText} />
              ) : (
                <p className="fl-muted">
                  平台暂未配置{order.payMethodText}，请联系客服（{config?.servicePhone || '平台客服'}）或切换支付方式重新下单。
                </p>
              )}
            </div>
            )}
            {qrImage && !previousProof && (
              <p className="fl-hint">
                使用{order.payMethod === 'alipay_qr' ? '支付宝' : '微信'}向上方收款码转账 <b>{fmtMoney(order.totalCents)}</b>，
                备注订单号 <b>{order.orderNo}</b>。转账成功后，请在下方确认支付。
              </p>
            )}
            {qr && (
              <details className="page-qr">
                <summary><Icon name="qr" size={17} />用手机打开此页（非收款码）<Icon name="chevronDown" size={15} /></summary>
                <img className="fl-qr-img" src={qr} alt="仅用于打开本支付页的二维码" />
              </details>
            )}

            {!showProofForm ? (
              <button type="button" className="fl-btn fl-btn-primary fl-btn-block" onClick={() => setShowProofForm(true)}>
                我已转账，下一步
              </button>
            ) : null}

            {showProofForm ? (
              <div className="fl-proof-box">
                <label className="fl-field">
                  <span className="fl-label">转账备注 / 说明（选填）</span>
                  <input
                    className="fl-input"
                    maxLength={128}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="如：已通过微信转账，备注订单号"
                  />
                </label>
                <label className="fl-field">
                  <span className="fl-label">凭证截图（选填）</span>
                  <input type="file" accept="image/*" onChange={uploadProof} disabled={uploading || busy} />
                </label>
                {proofUrl ? (
                  <div className="fl-img-preview">
                    <img src={proofUrl} alt="支付凭证" />
                    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setProofUrl('')}>
                      移除
                    </button>
                  </div>
                ) : null}
                <button type="button" className="fl-btn fl-btn-primary fl-btn-block" onClick={submitProof} disabled={busy || uploading}>
                  {busy ? '确认中…' : '确认已转账'}
                </button>
              </div>
            ) : null}
          </section>

          <div className="fl-actions" style={{ marginTop: 12 }}>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={load}>
              刷新状态
            </button>
            {order.payStatus === 'unpaid' ? (
              <button type="button" className="fl-btn fl-btn-ghost fl-danger" onClick={cancelOrder} disabled={busy || uploading}>
                取消订单
              </button>
            ) : null}
          </div>
        </>
      )}
      </div>
    </>
  );
}
