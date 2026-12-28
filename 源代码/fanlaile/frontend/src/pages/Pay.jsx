import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, uploadFile } from '../api';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';

export default function Pay() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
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
    if (busy) return;
    setBusy(true);
    try {
      await api.post('/orders/' + id + '/pay-proof', { payNote: note.trim(), proofUrl });
      toast('已提交，等待平台确认到账', 'ok');
      setShowProofForm(false);
      await load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async () => {
    if (!window.confirm('确定取消该订单吗？取消后库存将释放')) return;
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

  const paid = order.payStatus === 'paid' || !['created'].includes(order.status);
  const isCash = order.payMethod === 'cash';
  const isSubmitted = order.payStatus === 'submitted';
  const qrData = order.payQr || {};
  const useAlipayQr = order.payMethod === 'alipay_qr';
  const qrImage = useAlipayQr
    ? qrData.alipayQr || config?.payAlipayQr
    : qrData.wechatQr || config?.payWechatQr;
  const qrSource = useAlipayQr ? qrData.alipaySource : qrData.wechatSource;

  return (
    <>
      <UserTop active="orders" />
      <div className="fl-page fl-page-narrow">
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
        <p className="fl-pay-amount-label">应付金额</p>
        <p className="fl-pay-amount">{fmtMoney(order.totalCents)}</p>
        <p className="fl-muted">
          支付方式：{order.payMethodText} · 状态：{order.statusText}
          {isCash ? '' : ` / ${order.payStatusText}`}
        </p>
      </section>

      {order.rejectReason ? (
        <div className="fl-card fl-alert-danger">
          <b>平台反馈：</b>
          {order.rejectReason}
        </div>
      ) : null}

      {paid || isCash ? (
        <section className="fl-card">
          <h3 className="fl-sub-title">{isCash ? '货到付款订单' : '订单已确认到账'}</h3>
          <p className="fl-muted">
            {isCash
              ? '本单为货到付款，送达时向骑手或商家支付即可，无需在此页面付款。'
              : '平台已确认收到款项，商家将尽快接单制作。'}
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
                扫码付款（转账时请备注订单号）
              </h3>
              {qrSource ? (
                <span className="fl-tag fl-tag-approved">
                  {qrSource === 'merchant' ? '本店收款码' : '平台收款码'}
                </span>
              ) : null}
            </div>
            {isSubmitted ? (
              <div className="fl-status fl-status-pending" style={{ marginBottom: 12 }}>
                <b>已提交支付凭证，等待平台确认到账</b>
                <span>平台管理员核对收款后会自动把订单更新为「已支付」，请稍后刷新。</span>
              </div>
            ) : null}
            <div className="fl-qr-wrap">
              {qrImage ? (
                <img className="fl-qr-img" src={qrImage} alt={order.payMethodText} />
              ) : (
                <p className="fl-muted">
                  平台暂未配置{order.payMethodText}，请联系客服（{config?.servicePhone || '平台客服'}）或切换支付方式重新下单。
                </p>
              )}
              {qr ? (
                <div className="fl-qr-dynamic">
                  <img className="fl-qr-img" src={qr} alt="本支付页二维码" />
                  <p className="fl-hint">用手机扫一扫打开本支付页</p>
                </div>
              ) : null}
            </div>
            <p className="fl-hint">
              请使用{order.payMethod === 'alipay_qr' ? '支付宝' : '微信'}向收款码转账 <b>{fmtMoney(order.totalCents)}</b>，
              并在转账备注中填写订单号 <b>{order.orderNo}</b>。完成后点击下方按钮提交凭证。
            </p>

            {!isSubmitted && !showProofForm ? (
              <button type="button" className="fl-btn fl-btn-primary fl-btn-block" onClick={() => setShowProofForm(true)}>
                我已支付，提交支付凭证
              </button>
            ) : null}

            {showProofForm || isSubmitted ? (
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
                  <input type="file" accept="image/*" onChange={uploadProof} disabled={uploading} />
                </label>
                {proofUrl ? (
                  <div className="fl-img-preview">
                    <img src={proofUrl} alt="支付凭证" />
                    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setProofUrl('')}>
                      移除
                    </button>
                  </div>
                ) : null}
                <button type="button" className="fl-btn fl-btn-primary fl-btn-block" onClick={submitProof} disabled={busy}>
                  {busy ? '提交中…' : isSubmitted ? '更新并重新提交凭证' : '提交凭证，等待确认'}
                </button>
              </div>
            ) : null}
          </section>

          <div className="fl-actions" style={{ marginTop: 12 }}>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={load}>
              刷新状态
            </button>
            {order.payStatus === 'unpaid' ? (
              <button type="button" className="fl-btn fl-btn-ghost fl-danger" onClick={cancelOrder}>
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
