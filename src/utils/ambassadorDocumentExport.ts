import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import type { AmbassadorDocumentRecord, AmbassadorProgramSettings } from '../types';
import { DEFAULT_AMBASSADOR_SETTINGS, formatDocumentDisplayDate } from './ambassadorUtils';
import { VIRINTERN_LOGO_ICON_PATH } from '../components/VirInternLogo';

// Exact CR80 ISO/IEC 7810 ID-1 proportions: 85.6 × 54 mm
const CR80_WIDTH_MM = 85.6;
const CR80_HEIGHT_MM = 54;
// 300 DPI canvas resolution
const CARD_W = 1011;
const CARD_H = 638;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function getInitials(name: string): string {
  const parts = String(name || 'VA')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'VA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
) {
  const raw = String(text || '');
  if (ctx.measureText(raw).width <= maxWidth) {
    ctx.fillText(raw, x, y);
    return;
  }
  let out = raw;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  ctx.fillText(`${out}…`, x, y);
}

function drawGeometricBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Deep corporate navy base
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#071426');
  bg.addColorStop(0.5, '#0B1F3A');
  bg.addColorStop(1, '#0F305C');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle electric-blue & cyan radial glow accents
  const glow1 = ctx.createRadialGradient(w * 0.92, h * 0.1, 10, w * 0.92, h * 0.1, 360);
  glow1.addColorStop(0, 'rgba(10, 102, 194, 0.44)');
  glow1.addColorStop(1, 'rgba(10, 102, 194, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.08, h * 0.9, 10, w * 0.08, h * 0.9, 300);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Fine architectural security diagonal lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1.5;
  for (let x = -h; x < w + h; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + h * 0.72, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle gold & cyan concentric rings top-right
  ctx.save();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w - 50, 70, 148, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.beginPath();
  ctx.arc(w - 50, 70, 212, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Top gold + electric-blue + cyan executive ribbon
  const ribbon = ctx.createLinearGradient(0, 0, w, 0);
  ribbon.addColorStop(0, '#C9A227');
  ribbon.addColorStop(0.28, '#E5C76B');
  ribbon.addColorStop(0.55, '#0A66C2');
  ribbon.addColorStop(1, '#38BDF8');
  ctx.fillStyle = ribbon;
  ctx.fillRect(0, 0, w, 14);
}

function drawDigitalSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  isRevoked: boolean
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = isRevoked ? 'rgba(220, 38, 38, 0.2)' : 'rgba(212, 175, 55, 0.12)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = isRevoked ? '#F87171' : '#E5C76B';
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.arc(0, 0, radius - 7, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = isRevoked ? 'rgba(248, 113, 113, 0.5)' : 'rgba(229, 199, 107, 0.5)';
  ctx.stroke();

  ctx.fillStyle = isRevoked ? '#FCA5A5' : '#E5C76B';
  ctx.font = '800 9px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VIRINTERN', 0, -10);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 10px Inter, Arial, sans-serif';
  ctx.fillText(isRevoked ? 'REVOKED' : 'SEAL 2027', 0, 3);
  ctx.fillStyle = isRevoked ? '#FCA5A5' : '#7DD3FC';
  ctx.font = '700 8px Inter, Arial, sans-serif';
  ctx.fillText(isRevoked ? 'INVALID' : 'VERIFIED', 0, 15);
  ctx.restore();
}

export async function renderIdCardFrontDataUrl(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas renderer.');

  const isRevoked = doc.status === 'revoked';

  // Rounded outer clip
  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Subtle gold inner executive border frame
  roundRectPath(ctx, 18, 24, CARD_W - 36, CARD_H - 42, 24);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.34)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Load assets in parallel
  const [logoImg, photoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    loadImage(photoUrlOverride || doc.photoUrl || ''),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 240,
      color: { dark: '#08182E', light: '#FFFFFF' },
    }).catch(() => null),
  ]);
  const qrImg = qrDataUrl ? await loadImage(qrDataUrl) : null;

  // Header brand lockup
  const logoBoxX = 48;
  const logoBoxY = 44;
  const logoBoxSize = 70;
  roundRectPath(ctx, logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, 16);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (logoImg) {
    ctx.drawImage(logoImg, logoBoxX + 9, logoBoxY + 9, logoBoxSize - 18, logoBoxSize - 18);
  } else {
    ctx.fillStyle = '#08182E';
    ctx.font = '800 32px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VI', logoBoxX + logoBoxSize / 2, logoBoxY + logoBoxSize / 2 + 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 35px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 134, 75);

  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 14.5px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR PROGRAM 2027', 134, 102);

  // Top-right Official Digital ID badge
  const badgeW = 240;
  const badgeH = 40;
  const badgeX = CARD_W - 48 - badgeW;
  const badgeY = 58;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 20);
  ctx.fillStyle = 'rgba(201, 162, 39, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 13px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('OFFICIAL DIGITAL ID', badgeX + badgeW / 2, badgeY + 25);
  ctx.textAlign = 'left';

  // Horizontal gold-cyan divider under header
  const divGrad = ctx.createLinearGradient(48, 0, CARD_W - 48, 0);
  divGrad.addColorStop(0, 'rgba(212, 175, 55, 0.8)');
  divGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.5)');
  divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.08)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(48, 136, CARD_W - 96, 2.5);

  // Left: Profile Photo / Initials Frame with gold + cyan gradient ring
  const photoX = 48;
  const photoY = 170;
  const photoSize = 196;
  ctx.save();
  roundRectPath(ctx, photoX, photoY, photoSize, photoSize, 26);
  const photoRing = ctx.createLinearGradient(photoX, photoY, photoX + photoSize, photoY + photoSize);
  photoRing.addColorStop(0, '#E5C76B');
  photoRing.addColorStop(0.5, '#38BDF8');
  photoRing.addColorStop(1, '#0A66C2');
  ctx.fillStyle = photoRing;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, photoX + 5, photoY + 5, photoSize - 10, photoSize - 10, 22);
  ctx.clip();
  if (photoImg) {
    const scale = Math.max((photoSize - 10) / photoImg.width, (photoSize - 10) / photoImg.height);
    const dw = photoImg.width * scale;
    const dh = photoImg.height * scale;
    ctx.drawImage(photoImg, photoX + photoSize / 2 - dw / 2, photoY + photoSize / 2 - dh / 2, dw, dh);
  } else {
    const initGrad = ctx.createLinearGradient(photoX, photoY, photoX + photoSize, photoY + photoSize);
    initGrad.addColorStop(0, '#10315B');
    initGrad.addColorStop(1, '#0A66C2');
    ctx.fillStyle = initGrad;
    ctx.fillRect(photoX + 5, photoY + 5, photoSize - 10, photoSize - 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 68px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(doc.name), photoX + photoSize / 2, photoY + photoSize / 2 + 4);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Ambassador ID Pill directly beneath photo
  roundRectPath(ctx, 48, 390, 196, 56, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E5C76B';
  ctx.font = '700 11px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AMBASSADOR ID', 146, 411);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(doc.ambassadorId, 146, 434);
  ctx.textAlign = 'left';

  // Middle: Identity & Academic Details
  const infoX = 278;
  const infoMaxW = 468;

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '800 14px Inter, Arial, sans-serif';
  ctx.fillText((doc.designation || 'STUDENT AMBASSADOR').toUpperCase(), infoX, 194);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 37px Inter, Arial, sans-serif';
  drawTruncatedText(ctx, doc.name, infoX, 238, infoMaxW);

  // Gold + Cyan accent bar under name
  const nameBar = ctx.createLinearGradient(infoX, 0, infoX + 90, 0);
  nameBar.addColorStop(0, '#E5C76B');
  nameBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = nameBar;
  ctx.fillRect(infoX, 254, 90, 4);

  const drawField = (label: string, value: string, y: number, w = infoMaxW) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 11.5px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), infoX, y);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 19.5px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', infoX, y + 25, w);
  };

  drawField('College / Institution', doc.college, 294);
  drawField('Department / Branch', doc.department || doc.university, 360);

  // Bottom Cohort & Validity row
  ctx.fillStyle = '#93C5FD';
  ctx.font = '700 11.5px Inter, Arial, sans-serif';
  ctx.fillText('VALIDITY PERIOD', infoX, 428);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 17.5px Inter, Arial, sans-serif';
  drawTruncatedText(
    ctx,
    `${formatDocumentDisplayDate(doc.validFrom)} – ${formatDocumentDisplayDate(doc.validUntil)}`,
    infoX,
    453,
    330
  );

  // Official Digital Seal inside mid-right lower area
  drawDigitalSeal(ctx, 684, 444, 42, isRevoked);

  // Right: High-contrast QR Code verification panel
  const qrPanelSize = 180;
  const qrPanelX = CARD_W - 48 - qrPanelSize;
  const qrPanelY = 172;
  roundRectPath(ctx, qrPanelX, qrPanelY, qrPanelSize, qrPanelSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (qrImg) {
    ctx.drawImage(qrImg, qrPanelX + 12, qrPanelY + 12, qrPanelSize - 24, qrPanelSize - 24);
  }
  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN TO VERIFY', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 24);
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 11px Inter, Arial, sans-serif';
  ctx.fillText('virintern.in/verify-ambassador', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 44);
  ctx.textAlign = 'left';

  // Footer strip
  ctx.fillStyle = 'rgba(4, 13, 27, 0.8)';
  ctx.fillRect(0, CARD_H - 90, CARD_W, 90);
  const footBar = ctx.createLinearGradient(0, 0, CARD_W, 0);
  footBar.addColorStop(0, '#C9A227');
  footBar.addColorStop(0.5, '#0A66C2');
  footBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = footBar;
  ctx.fillRect(0, CARD_H - 90, CARD_W, 2);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 15px Inter, Arial, sans-serif';
  ctx.fillText(`Serial: ${doc.serialNumber}  ·  Cohort: ${doc.cohortName || '2027'}`, 48, CARD_H - 44);

  ctx.fillStyle = '#E5C76B';
  ctx.font = '700 15.5px Inter, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('https://virintern.in', CARD_W - 48, CARD_H - 44);
  ctx.textAlign = 'left';

  // Subtle status watermark if revoked
  if (isRevoked) {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-380, -48, 760, 96);
    ctx.fillStyle = '#FCA5A5';
    ctx.font = '900 54px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REVOKED', 0, 2);
    ctx.restore();
  }

  ctx.restore();
  return canvas.toDataURL('image/png', 1.0);
}

export async function renderIdCardBackDataUrl(doc: AmbassadorDocumentRecord): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas renderer.');

  const isRevoked = doc.status === 'revoked';

  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Subtle gold inner border frame
  roundRectPath(ctx, 18, 24, CARD_W - 36, CARD_H - 42, 24);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.34)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const [logoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 240,
      color: { dark: '#08182E', light: '#FFFFFF' },
    }).catch(() => null),
  ]);
  const qrImg = qrDataUrl ? await loadImage(qrDataUrl) : null;

  // Header strip
  if (logoImg) {
    roundRectPath(ctx, 50, 48, 56, 56, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.drawImage(logoImg, 57, 55, 42, 42);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 30px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 124, 76);
  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 14.5px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR PROGRAM 2027', 124, 100);

  const divGrad = ctx.createLinearGradient(50, 0, CARD_W - 50, 0);
  divGrad.addColorStop(0, 'rgba(212, 175, 55, 0.8)');
  divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.4)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(50, 128, CARD_W - 100, 2);

  // Credential summary grid
  const drawRow = (label: string, value: string, x: number, y: number, w = 290, mono = false) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 11.5px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), x, y);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = mono
      ? '800 21px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '700 19.5px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', x, y + 27, w);
  };

  drawRow('Ambassador ID', doc.ambassadorId, 52, 168, 300, true);
  drawRow('Official Referral Code', doc.referralCode, 380, 168, 300, true);
  drawRow(
    'Program Validity',
    `${formatDocumentDisplayDate(doc.validFrom)} – ${formatDocumentDisplayDate(doc.validUntil)}`,
    52,
    252,
    340
  );
  drawRow('Program Mode', 'Hybrid · 3 Months', 420, 252, 260);
  drawRow('Document Serial Number', doc.serialNumber, 52, 336, 360, true);
  drawRow('Official Issue Date', formatDocumentDisplayDate(doc.issuedAt), 420, 336, 260);

  // QR block on right
  const qrSize = 186;
  const qrX = CARD_W - 52 - qrSize;
  const qrY = 166;
  roundRectPath(ctx, qrX, qrY, qrSize, qrSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (qrImg) {
    ctx.drawImage(qrImg, qrX + 12, qrY + 12, qrSize - 24, qrSize - 24);
  }
  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ONLINE VERIFICATION', qrX + qrSize / 2, qrY + qrSize + 24);
  ctx.textAlign = 'left';

  // Verification instructions box
  roundRectPath(ctx, 50, 412, CARD_W - 100, 74, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 12.5px Inter, Arial, sans-serif';
  ctx.fillText('VERIFICATION INSTRUCTIONS', 70, 440);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 14px Inter, Arial, sans-serif';
  ctx.fillText(
    `Scan the QR code or visit https://virintern.in/verify-ambassador/${doc.ambassadorId} to verify active status.`,
    70,
    466
  );

  // Mandatory official disclaimer footer
  ctx.fillStyle = 'rgba(4, 13, 27, 0.84)';
  ctx.fillRect(0, CARD_H - 118, CARD_W, 118);
  const footBar = ctx.createLinearGradient(0, 0, CARD_W, 0);
  footBar.addColorStop(0, '#C9A227');
  footBar.addColorStop(0.5, '#0A66C2');
  footBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = footBar;
  ctx.fillRect(0, CARD_H - 118, CARD_W, 2);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13.5px Inter, Arial, sans-serif';
  ctx.fillText(
    'This card is an official digital identification issued solely for participation in the VirIntern',
    52,
    CARD_H - 74
  );
  ctx.fillText(
    'Student Ambassador Program. It is NOT a government-issued identity card or legal employment proof.',
    52,
    CARD_H - 50
  );
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 14px Inter, Arial, sans-serif';
  ctx.fillText('VirIntern · Official Campus Leadership Network · https://virintern.in', 52, CARD_H - 22);

  if (isRevoked) {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-380, -48, 760, 96);
    ctx.fillStyle = '#FCA5A5';
    ctx.font = '900 54px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REVOKED', 0, 2);
    ctx.restore();
  }

  ctx.restore();
  return canvas.toDataURL('image/png', 1.0);
}

function triggerDownload(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Downloads a crisp standalone high-resolution QR Code PNG encoding the exact verification URL.
 */
export async function downloadAmbassadorQrPng(
  ambassadorId: string,
  verificationUrl: string
): Promise<void> {
  const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 480,
    color: { dark: '#08182E', light: '#FFFFFF' },
  });
  const qrImg = await loadImage(qrDataUrl);
  if (!qrImg) {
    triggerDownload(qrDataUrl, `VirIntern-QR-${ambassadorId}.png`);
    return;
  }
  const c = document.createElement('canvas');
  c.width = 560;
  c.height = 640;
  const ctx = c.getContext('2d');
  if (!ctx) {
    triggerDownload(qrDataUrl, `VirIntern-QR-${ambassadorId}.png`);
    return;
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);

  // Navy top bar + gold stripe
  ctx.fillStyle = '#08182E';
  ctx.fillRect(0, 0, c.width, 64);
  ctx.fillStyle = '#C9A227';
  ctx.fillRect(0, 64, c.width, 4);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 22px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VIRINTERN AMBASSADOR VERIFICATION', c.width / 2, 41);

  ctx.drawImage(qrImg, 40, 88, 480, 480);

  ctx.fillStyle = '#08182E';
  ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(String(ambassadorId).toUpperCase(), c.width / 2, 595);

  ctx.fillStyle = '#0A66C2';
  ctx.font = '600 13px Inter, Arial, sans-serif';
  ctx.fillText(verificationUrl, c.width / 2, 622);

  triggerDownload(c.toDataURL('image/png', 1.0), `VirIntern-QR-${ambassadorId}.png`);
}

/**
 * Downloads a crisp high-resolution PNG containing both Front and Back of the CR80 Digital ID Card.
 */
export async function downloadIdCardPng(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<void> {
  const [frontUrl, backUrl] = await Promise.all([
    renderIdCardFrontDataUrl(doc, photoUrlOverride),
    renderIdCardBackDataUrl(doc),
  ]);
  const [frontImg, backImg] = await Promise.all([loadImage(frontUrl), loadImage(backUrl)]);
  if (!frontImg || !backImg) {
    triggerDownload(frontUrl, `VirIntern-ID-${doc.ambassadorId}-front.png`);
    return;
  }

  const pad = 64;
  const labelH = 38;
  const gap = 52;
  const sheet = document.createElement('canvas');
  sheet.width = CARD_W + pad * 2;
  sheet.height = CARD_H * 2 + pad * 2 + labelH * 2 + gap;
  const ctx = sheet.getContext('2d');
  if (!ctx) {
    triggerDownload(frontUrl, `VirIntern-ID-${doc.ambassadorId}-front.png`);
    return;
  }

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.fillStyle = '#08182E';
  ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('FRONT SIDE — CR80 (85.6 × 54 mm)', pad, pad - 14 + 28);
  ctx.drawImage(frontImg, pad, pad + labelH, CARD_W, CARD_H);

  const backTop = pad + labelH + CARD_H + gap;
  ctx.fillStyle = '#08182E';
  ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('BACK SIDE — VERIFICATION & DISCLAIMER', pad, backTop - 14 + 28);
  ctx.drawImage(backImg, pad, backTop + labelH, CARD_W, CARD_H);

  triggerDownload(sheet.toDataURL('image/png', 1.0), `VirIntern-ID-${doc.ambassadorId}.png`);
}

/**
 * Downloads a 2-page PDF with exact CR80 physical dimensions (85.6 × 54 mm landscape).
 */
export async function downloadIdCardPdf(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<void> {
  const [frontUrl, backUrl] = await Promise.all([
    renderIdCardFrontDataUrl(doc, photoUrlOverride),
    renderIdCardBackDataUrl(doc),
  ]);

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [CR80_WIDTH_MM, CR80_HEIGHT_MM],
    compress: true,
  });

  pdf.addImage(frontUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM);
  pdf.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'landscape');
  pdf.addImage(backUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM);
  pdf.save(`VirIntern-ID-${doc.ambassadorId}.pdf`);
}

/**
 * Downloads an Executive Corporate A4 Appointment / Joining Letter PDF (210 × 297 mm).
 * Deep navy, electric blue, cyan & gold accents with security border, watermark, digital seal & scannable QR.
 */
export async function downloadAppointmentLetterPdf(
  doc: AmbassadorDocumentRecord,
  settings?: Partial<AmbassadorProgramSettings>
): Promise<void> {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const marginX = 16;
  const contentW = pageW - marginX * 2;
  const isRevoked = doc.status === 'revoked';

  const programName =
    settings?.programName ||
    DEFAULT_AMBASSADOR_SETTINGS.programName ||
    'VirIntern Student Ambassador Program 2027';
  const durationMonths = Number(
    settings?.durationMonths ?? DEFAULT_AMBASSADOR_SETTINGS.durationMonths ?? 3
  );
  const programDuration = `${durationMonths} Month${durationMonths === 1 ? '' : 's'}`;
  const programMode = settings?.programModel || DEFAULT_AMBASSADOR_SETTINGS.programModel || 'Hybrid';
  const commissionPercent = Number(
    settings?.commissionPercent ?? DEFAULT_AMBASSADOR_SETTINGS.commissionPercent ?? 10
  );
  const minWithdrawalInr = Number(
    settings?.minWithdrawalInr ?? DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr ?? 500
  );
  const signatoryName =
    doc.signatoryName || settings?.authorizedSignatoryName || 'Preetham B R';
  const signatoryTitle =
    doc.signatoryTitle || settings?.authorizedSignatoryTitle || 'CEO of VirIntern';
  const signatoryNote = doc.signatoryNote ?? settings?.authorizedSignatoryNote ?? '';

  const [logoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 220,
      color: { dark: '#08182E', light: '#FFFFFF' },
    }).catch(() => null),
  ]);

  // Crisp subtle gold inner border frame
  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.35);
  pdf.rect(5, 5, pageW - 10, pageH - 10);

  // Subtle diagonal geometric watermark across body
  pdf.saveGraphicsState?.();
  try {
    pdf.setTextColor(238, 242, 247);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(54);
    pdf.text('VIRINTERN', pageW / 2, pageH / 2 + 12, {
      align: 'center',
      angle: 32,
    });
  } catch {}
  pdf.restoreGraphicsState?.();

  // Deep Navy Corporate Header Band
  pdf.setFillColor(8, 24, 46); // #08182E
  pdf.rect(0, 0, pageW, 38, 'F');

  // Subtle decorative electric-blue band top-right
  pdf.setFillColor(10, 102, 194);
  pdf.triangle(pageW - 60, 0, pageW, 0, pageW, 38, 'F');

  // Dual gold + electric blue + cyan ribbon under header
  pdf.setFillColor(201, 162, 39);
  pdf.rect(0, 38, 70, 2.2, 'F');
  pdf.setFillColor(10, 102, 194);
  pdf.rect(70, 38, 70, 2.2, 'F');
  pdf.setFillColor(56, 189, 248);
  pdf.rect(140, 38, 70, 2.2, 'F');

  // Logo badge
  if (logoImg) {
    try {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const cx = c.getContext('2d');
      if (cx) {
        cx.fillStyle = '#FFFFFF';
        roundRectPath(cx, 0, 0, 128, 128, 22);
        cx.fill();
        cx.drawImage(logoImg, 14, 14, 100, 100);
        pdf.addImage(c.toDataURL('image/png'), 'PNG', marginX, 9, 20, 20);
      }
    } catch {}
  }

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(19);
  pdf.text('VIRINTERN', marginX + 24, 17.5);

  pdf.setTextColor(229, 199, 107);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.text(programName.toUpperCase(), marginX + 24, 23.5);

  pdf.setTextColor(186, 230, 253);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.text('Official Campus Leadership Network  ·  https://virintern.in', marginX + 24, 28.5);

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text(`REF: ${doc.serialNumber}`, pageW - marginX, 17, { align: 'right' });
  pdf.setTextColor(226, 232, 240);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.text(`Issued: ${formatDocumentDisplayDate(doc.issuedAt)}`, pageW - marginX, 22.5, { align: 'right' });

  // Executive Heading
  let y = 49;
  pdf.setTextColor(179, 139, 29);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('EXECUTIVE CREDENTIAL DOCUMENT', pageW / 2, y, { align: 'center' });
  y += 6.2;
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text('OFFICIAL APPOINTMENT LETTER', pageW / 2, y, { align: 'center' });
  y += 3;
  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.5);
  pdf.line(marginX + 35, y, pageW - marginX - 35, y);
  y += 6;

  // Revoked Banner
  if (isRevoked) {
    pdf.setFillColor(254, 242, 242);
    pdf.setDrawColor(220, 38, 38);
    pdf.roundedRect(marginX, y, contentW, 10, 1.5, 1.5, 'FD');
    pdf.setTextColor(185, 28, 28);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text(
      `REVOKED DOCUMENT${doc.revokedReason ? ` — Reason: ${doc.revokedReason}` : ''}`,
      pageW / 2,
      y + 6.5,
      { align: 'center' }
    );
    y += 14;
  }

  // Recipient & Date Block
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text('TO,', marginX, y);
  pdf.text(`DATE OF ISSUE: ${formatDocumentDisplayDate(doc.issuedAt)}`, pageW - marginX, y, {
    align: 'right',
  });
  y += 4.8;
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.text(doc.name, marginX, y);
  pdf.setFontSize(8.5);
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Cohort: ${doc.cohortName || 'January–March 2027'}`, pageW - marginX, y, { align: 'right' });
  y += 4.8;
  pdf.setFontSize(9);
  pdf.text(doc.college, marginX, y);
  const deptUniv = [doc.department, doc.university].filter(Boolean).join(' · ');
  if (deptUniv) {
    y += 4.2;
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(deptUniv, marginX, y);
  }
  y += 7;

  // Subject bar
  pdf.setFillColor(240, 247, 255);
  pdf.setDrawColor(191, 219, 254);
  pdf.roundedRect(marginX, y, contentW, 9.5, 1.5, 1.5, 'FD');
  pdf.setFillColor(10, 102, 194);
  pdf.rect(marginX, y, 2.2, 9.5, 'F');
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.text(
    `Subject: Appointment as ${doc.designation || 'Student Ambassador'} — ${programName}`,
    marginX + 5,
    y + 6.2
  );
  y += 14.5;

  // Greeting & opening paragraph
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.2);
  pdf.text(`Dear ${doc.name},`, marginX, y);
  y += 5.2;
  const p1 = `We are honored to confirm your official selection and appointment as a ${
    doc.designation || 'Student Ambassador'
  } under the ${programName}. Following the successful review and administrator approval of your application, you are authorized to represent VirIntern across your campus community during the designated ${programDuration.toLowerCase()} leadership cohort.`;
  const p1Lines = pdf.splitTextToSize(p1, contentW);
  pdf.text(p1Lines, marginX, y);
  y += p1Lines.length * 4.4 + 4;

  // Two-column Executive Appointment Details Table
  const appointmentStatusLabel = isRevoked
    ? 'Revoked'
    : doc.status === 'superseded'
    ? 'Superseded'
    : 'Approved & Active';

  const detailsRows: Array<[string, string, boolean?]> = [
    ['Appointment Ref. No.', doc.serialNumber, true],
    ['Full Name', doc.name, false],
    ['Ambassador ID', doc.ambassadorId, true],
    ['Official Designation', doc.designation || 'Student Ambassador', false],
    ['College / Institution', doc.college, false],
    ['Department / Branch', doc.department || doc.university || '—', false],
    ['Program Commencement', formatDocumentDisplayDate(doc.validFrom), false],
    ['Program Completion', formatDocumentDisplayDate(doc.validUntil), false],
    ['Program Duration', programDuration, false],
    ['Program Mode', programMode, false],
    ['Appointment Status', appointmentStatusLabel, false],
    ['Assigned Referral Code', doc.referralCode, true],
  ];

  const headerH = 7;
  const rowH = 9.5;
  const rowsCount = Math.ceil(detailsRows.length / 2);
  const tableH = headerH + rowsCount * rowH;

  pdf.setFillColor(11, 31, 58);
  pdf.rect(marginX, y, contentW, headerH, 'F');
  pdf.setTextColor(229, 199, 107);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('APPOINTMENT & PROGRAM DETAILS', marginX + 3.5, y + 4.8);
  pdf.setTextColor(186, 230, 253);
  pdf.text(`VERIFIED RECORD · v${doc.version}`, pageW - marginX - 3.5, y + 4.8, { align: 'right' });

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.rect(marginX, y + headerH, contentW, rowsCount * rowH, 'FD');

  const colW = contentW / 2;
  pdf.line(marginX + colW, y + headerH, marginX + colW, y + tableH);

  detailsRows.forEach(([label, val, mono], idx) => {
    const row = Math.floor(idx / 2);
    const col = idx % 2;
    const cellX = marginX + col * colW + 3.5;
    const cellY = y + headerH + row * rowH;
    if (col === 0 && row > 0) {
      pdf.setDrawColor(226, 232, 240);
      pdf.line(marginX, cellY, pageW - marginX, cellY);
    }
    pdf.setTextColor(100, 116, 139);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.5);
    pdf.text(label.toUpperCase(), cellX, cellY + 3.3);

    if (label === 'Appointment Status') {
      pdf.setTextColor(isRevoked ? 185 : 4, isRevoked ? 28 : 120, isRevoked ? 28 : 87);
      pdf.setFont('helvetica', 'bold');
    } else if (mono) {
      pdf.setTextColor(10, 102, 194);
      pdf.setFont('courier', 'bold');
    } else {
      pdf.setTextColor(8, 24, 46);
      pdf.setFont('helvetica', 'bold');
    }
    pdf.setFontSize(8.2);
    const truncated = String(val || '—').length > 40 ? `${String(val).slice(0, 38)}…` : String(val || '—');
    pdf.text(truncated, cellX, cellY + 7.5);
  });

  y += tableH + 6;

  // Two Side-by-Side Cards: Roles & Recognition/Incentives
  const cardGap = 5;
  const cardW = (contentW - cardGap) / 2;
  const cardH = 38;

  // Roles Card
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(marginX, y, cardW, cardH, 1.5, 1.5, 'FD');
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text('ROLES & RESPONSIBILITIES', marginX + 3.5, y + 6);
  pdf.setDrawColor(201, 162, 39);
  pdf.line(marginX + 3.5, y + 7.8, marginX + cardW - 3.5, y + 7.8);

  const roles = [
    'Represent VirIntern professionally across your campus.',
    'Promote verified internships & skill-building projects.',
    'Share accurate updates with your referral code.',
    'Submit authentic outreach reports via the portal.',
  ];
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.6);
  pdf.setTextColor(51, 65, 85);
  let ry = y + 12.5;
  roles.forEach((item) => {
    const lines = pdf.splitTextToSize(`• ${item}`, cardW - 7);
    pdf.text(lines, marginX + 3.5, ry);
    ry += lines.length * 3.8 + 1.2;
  });

  // Recognition & Incentives Card
  const card2X = marginX + cardW + cardGap;
  pdf.setFillColor(255, 253, 246);
  pdf.setDrawColor(229, 199, 107);
  pdf.roundedRect(card2X, y, cardW, cardH, 1.5, 1.5, 'FD');
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text('RECOGNITION & INCENTIVES', card2X + 3.5, y + 6);
  pdf.setDrawColor(201, 162, 39);
  pdf.line(card2X + 3.5, y + 7.8, card2X + cardW - 3.5, y + 7.8);

  const incentives = [
    `${commissionPercent}% commission on eligible verified paid orders.`,
    `Minimum wallet withdrawal threshold: Rs. ${minWithdrawalInr}.`,
    'Verified certificates for Appointment & Completion.',
    'Leaderboard honors & approved monthly competitions.',
  ];
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.6);
  pdf.setTextColor(51, 65, 85);
  ry = y + 12.5;
  incentives.forEach((item) => {
    const lines = pdf.splitTextToSize(`• ${item}`, cardW - 7);
    pdf.text(lines, card2X + 3.5, ry);
    ry += lines.length * 3.8 + 1.2;
  });

  y += cardH + 5.5;

  // Expectations & Code of Conduct Box
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(marginX, y, contentW, 18, 1.5, 1.5, 'FD');
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('EXPECTATIONS & CODE OF CONDUCT', marginX + 3.5, y + 5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.6);
  pdf.setTextColor(51, 65, 85);
  const conductText =
    'Ambassadors must uphold integrity, transparency, and respect for student communities at all times. Misrepresentation, spam, fabricated activity claims, or self-referrals violate program guidelines and may result in immediate revocation of this appointment and associated credentials.';
  pdf.text(pdf.splitTextToSize(conductText, contentW - 7), marginX + 3.5, y + 9.5);
  y += 24;

  // Bottom Authorized Signatory, Official Digital Seal & QR Verification Area
  pdf.setDrawColor(203, 213, 225);
  pdf.line(marginX, y, pageW - marginX, y);
  y += 6;

  // Signatory block
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.text('Issued with authority by,', marginX, y);
  y += 8;
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(signatoryName, marginX, y);
  y += 2;
  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.7);
  pdf.line(marginX, y, marginX + 54, y);
  y += 4.5;
  pdf.setTextColor(10, 102, 194);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.text(signatoryTitle || 'CEO of VirIntern', marginX, y);
  y += 4.2;
  pdf.setTextColor(71, 85, 105);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.text('VirIntern  ·  https://virintern.in', marginX, y);
  if (signatoryNote) {
    y += 4;
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(7.2);
    pdf.setTextColor(100, 116, 139);
    pdf.text(signatoryNote, marginX, y);
  }

  // Official Digital Corporate Seal Badge
  const sealX = marginX + 86;
  const sealY = y - 11;
  pdf.setDrawColor(isRevoked ? 220 : 201, isRevoked ? 38 : 162, isRevoked ? 38 : 39);
  pdf.setLineWidth(0.6);
  pdf.circle(sealX, sealY, 13, 'S');
  pdf.setLineWidth(0.25);
  pdf.circle(sealX, sealY, 11.2, 'S');
  pdf.setTextColor(isRevoked ? 185 : 8, isRevoked ? 28 : 24, isRevoked ? 28 : 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(5.5);
  pdf.text('VIRINTERN OFFICIAL', sealX, sealY - 3, { align: 'center' });
  pdf.setTextColor(isRevoked ? 185 : 179, isRevoked ? 28 : 139, isRevoked ? 28 : 29);
  pdf.setFontSize(6.5);
  pdf.text(isRevoked ? 'REVOKED' : 'DIGITAL SEAL', sealX, sealY + 1.5, { align: 'center' });
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(5);
  pdf.text(doc.ambassadorId, sealX, sealY + 5.5, { align: 'center' });

  // Scannable QR Verification Card on right
  if (qrDataUrl) {
    const qrBoxW = 34;
    const qrBoxH = 40;
    const qrBoxX = pageW - marginX - qrBoxW;
    const qrBoxY = y - 24;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(11, 31, 58);
    pdf.setLineWidth(0.4);
    pdf.roundedRect(qrBoxX, qrBoxY, qrBoxW, qrBoxH, 2, 2, 'FD');
    pdf.addImage(qrDataUrl, 'PNG', qrBoxX + 3, qrBoxY + 2.5, 28, 28);
    pdf.setTextColor(8, 24, 46);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.5);
    pdf.text('SCAN TO VERIFY', qrBoxX + qrBoxW / 2, qrBoxY + 34, { align: 'center' });
    pdf.setTextColor(10, 102, 194);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(6.3);
    pdf.text(doc.ambassadorId, qrBoxX + qrBoxW / 2, qrBoxY + 37.8, { align: 'center' });
  }

  // Executive Navy Footer Band
  pdf.setFillColor(8, 24, 46);
  pdf.rect(0, pageH - 18, pageW, 18, 'F');
  pdf.setFillColor(201, 162, 39);
  pdf.rect(0, pageH - 18, pageW, 1.2, 'F');
  pdf.setTextColor(203, 213, 225);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.8);
  pdf.text(
    `This appointment letter confirms honorary student participation in the ${programName}. Not an employment contract or government ID.`,
    pageW / 2,
    pageH - 11.2,
    { align: 'center' }
  );
  pdf.setTextColor(56, 189, 248);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(7.2);
  pdf.text(`Verify online: ${doc.verificationUrl}`, pageW / 2, pageH - 6.2, { align: 'center' });

  pdf.save(`VirIntern-Appointment-Letter-${doc.ambassadorId}.pdf`);
}
