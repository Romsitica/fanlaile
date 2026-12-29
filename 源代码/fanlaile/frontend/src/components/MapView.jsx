import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { hasCoords, wgs84ToGcj02 } from '../geo';

/* 高德栅格瓦片（免 Key），页面坐标为 WGS84，绘制时转 GCJ-02 */
const TILE_URL =
  'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=256&style=8&x={x}&y={y}&z={z}';

const PIN_TEXT = { shop: '取', dest: '送', rider: '骑', me: '我', stop: '' };

function pinIcon(kind, label, highlight) {
  const badge = document.createElement('div');
  badge.className = 'fl-map-pin fl-map-pin-' + kind + (highlight ? ' is-hl' : '');
  badge.textContent = label || PIN_TEXT[kind] || '';
  return L.divIcon({
    className: 'fl-map-icon-wrap',
    html: badge,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

/**
 * 通用地图组件：
 * markers: [{ lat, lng, kind: 'shop'|'dest'|'rider'|'me'|'stop', label?, title?, highlight? }]
 * lines:   [{ points: [[lat,lng],...], color?, weight?, dashArray?, opacity? }]
 * fitKey:  固定点（非 rider）变化或 fitKey 改变时才自动缩放到合适视野，避免轮询时“拉回”
 */
export default function MapView({
  markers = [],
  lines = [],
  height = 240,
  center = [31.2304, 121.4737],
  zoom = 14,
  fit = true,
  fitKey = '',
  className = '',
}) {
  const [tileFailed, setTileFailed] = useState(false);
  const hasAny = (markers || []).some((m) => m && hasCoords(m.lat, m.lng));
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const sigRef = useRef('');

  useEffect(() => {
    if (!boxRef.current || !hasAny) return undefined;
    setTileFailed(false);
    const map = L.map(boxRef.current, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
      doubleClickZoom: true,
    });
    const tiles = L.tileLayer(TILE_URL, {
      subdomains: '1234',
      minZoom: 3,
      maxZoom: 18,
      attribution: '&copy; 高德地图',
    });
    const onTileError = () => setTileFailed(true);
    const onTileLoad = () => setTileFailed(false);
    tiles.on('tileerror', onTileError).on('tileload', onTileLoad).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    const [cLat, cLng] = wgs84ToGcj02(center[0], center[1]);
    if (!fit) map.setView([cLat, cLng], zoom);
    mapRef.current = map;
    const timer = setTimeout(() => map.invalidateSize(), 180);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (mapRef.current) mapRef.current.invalidateSize();
      });
      ro.observe(boxRef.current);
    }
    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
      tiles.off('tileerror', onTileError).off('tileload', onTileLoad);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      sigRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAny]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const pts = [];
    const stablePts = [];

    (lines || []).forEach((line) => {
      const path = (line.points || [])
        .filter((p) => p && hasCoords(p[0], p[1]))
        .map((p) => wgs84ToGcj02(Number(p[0]), Number(p[1])));
      if (path.length > 1) {
        L.polyline(path, {
          color: line.color || '#ff591c',
          weight: line.weight || 4,
          opacity: line.opacity == null ? 0.85 : line.opacity,
          dashArray: line.dashArray || null,
          lineJoin: 'round',
          lineCap: 'round',
        }).addTo(group);
        pts.push(...path);
      }
    });

    (markers || []).forEach((m) => {
      if (!m || !hasCoords(m.lat, m.lng)) return;
      const [lat, lng] = wgs84ToGcj02(Number(m.lat), Number(m.lng));
      const marker = L.marker([lat, lng], {
        icon: pinIcon(m.kind || 'stop', m.label, m.highlight),
        title: m.title || m.label || '地图标记',
        zIndexOffset: m.kind === 'rider' || m.kind === 'me' ? 600 : 100,
      });
      if (m.title) {
        const tooltip = document.createElement('span');
        tooltip.textContent = m.title;
        marker.bindTooltip(tooltip, {
          direction: 'top',
          offset: [0, -14],
          className: 'fl-map-tip',
        });
      }
      marker.addTo(group);
      pts.push([lat, lng]);
      if (m.kind !== 'rider' && m.kind !== 'me') stablePts.push([lat, lng]);
    });

    const sig = (fitKey || '') + '|' + stablePts.map((p) => p[0].toFixed(4) + ',' + p[1].toFixed(4)).join(';');
    if (fit && pts.length && sig !== sigRef.current) {
      sigRef.current = sig;
      if (pts.length === 1) {
        map.setView(pts[0], 15);
      } else {
        const bounds = L.latLngBounds(stablePts.length ? stablePts : pts);
        if (pts.length > 1) bounds.extend(L.latLngBounds(pts));
        map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16 });
      }
    }
  }, [markers, lines, fit, fitKey, hasAny]);

  return (
    <div className={'fl-map-wrap ' + className} style={{ height }}>
      <div ref={boxRef} className="fl-map" aria-label="配送位置地图" role="region" style={{ height }} />
      {hasAny && tileFailed && <span className="map-no-tiles" role="status">底图暂不可用，仅显示位置与路线</span>}
      {!hasAny ? <div className="fl-map-empty">暂无可用的位置坐标</div> : null}
    </div>
  );
}
