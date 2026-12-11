/**
 * qr-media.js - Xử lý VietQR (Offline EMVCo fallback + VietQR PNG/SVG + SePay),
 * Barcode CODE128, QR góc phải hóa đơn, html2canvas chụp ảnh, Web Share API & Clipboard.
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const CFG = global.AppConfig;

  /**
   * Tạo ảnh QR offline chuẩn EMVCo dưới dạng DataURL bằng QRCode.js.
   */
  function generateLocalVietQRDataUrl(bankCfg, amount, description) {
    if (!bankCfg || !bankCfg.accNum || typeof global.QRCode === 'undefined') return '';
    const bankMeta = CFG.getBankByCode(bankCfg.bankId);
    const payload = C.buildVietQRPayload({
      bin: bankCfg.bin || bankMeta.bin,
      accountNumber: bankCfg.accNum,
      amount: C.toNonNegativeNumber(amount),
      description: description || ''
    });
    if (!payload) return '';

    const tempDiv = document.createElement('div');
    tempDiv.style.position = 'fixed';
    tempDiv.style.left = '-9999px';
    tempDiv.style.top = '-9999px';
    document.body.appendChild(tempDiv);

    let dataUrl = '';
    try {
      new global.QRCode(tempDiv, {
        text: payload,
        width: 240,
        height: 240,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: global.QRCode.CorrectLevel.M
      });
      const canvas = tempDiv.querySelector('canvas');
      if (canvas) {
        dataUrl = canvas.toDataURL('image/png');
      } else {
        const img = tempDiv.querySelector('img');
        if (img && img.src) dataUrl = img.src;
      }
    } catch (e) {
      console.warn('Lỗi tạo QR offline:', e);
    } finally {
      tempDiv.remove();
    }
    return dataUrl;
  }

  /**
   * Thăm dò ảnh QR mạng theo thứ tự: vietqr.io (.png) -> vietqr.io (.svg) -> qr.sepay.vn.
   * Luôn hiển thị QR offline EMVCo ngay lập tức để không bị trắng ảnh.
   */
  function setVietQRImage(imgEl, bankCfg, amount, addInfo) {
    if (!imgEl) return;
    if (!bankCfg || !bankCfg.accNum) {
      imgEl.style.display = 'none';
      imgEl.src = '';
      delete imgEl.dataset.localQr;
      return;
    }

    const numAmt = C.toNonNegativeNumber(amount);
    const cleanInfo = C.removeVietnameseTones(addInfo || '').slice(0, 50);
    const cleanName = C.removeVietnameseTones(bankCfg.accName || '');
    const cleanAcc = String(bankCfg.accNum || '').replace(/\s+/g, '');
    const bankId = String(bankCfg.bankId || 'MB').trim().toUpperCase();

    // 1. Vẽ QR offline EMVCo ngay lập tức
    const localDataUrl = generateLocalVietQRDataUrl(bankCfg, numAmt, cleanInfo);
    imgEl.style.display = 'block';
    if (localDataUrl) {
      imgEl.dataset.localQr = localDataUrl;
      imgEl.src = localDataUrl;
    }

    // Gắn token chống race-condition nếu người dùng đổi số tiền liên tục
    const reqToken = String(Date.now()) + '_' + Math.random();
    imgEl.dataset.qrReqToken = reqToken;

    // 2. Danh sách URL dự phòng
    const qInfo = encodeURIComponent(cleanInfo);
    const qName = encodeURIComponent(cleanName);
    const urls = [
      `https://img.vietqr.io/image/${bankId}-${cleanAcc}-compact.png?amount=${numAmt}&addInfo=${qInfo}&accountName=${qName}`,
      `https://img.vietqr.io/image/${bankId}-${cleanAcc}-compact.svg?amount=${numAmt}&addInfo=${qInfo}&accountName=${qName}`,
      `https://qr.sepay.vn/img?acc=${encodeURIComponent(cleanAcc)}&bank=${encodeURIComponent(bankId)}&amount=${numAmt}&des=${qInfo}&template=compact`
    ];

    function tryNext(idx) {
      if (idx >= urls.length) return; // Giữ nguyên QR offline
      const probe = new Image();
      probe.referrerPolicy = 'no-referrer';
      probe.onload = () => {
        if (imgEl.dataset.qrReqToken === reqToken) {
          imgEl.dataset.remoteQr = urls[idx];
          imgEl.src = urls[idx];
        }
      };
      probe.onerror = () => {
        if (imgEl.dataset.qrReqToken === reqToken) {
          tryNext(idx + 1);
        }
      };
      probe.src = urls[idx];
    }

    tryNext(0);
  }

  /**
   * Trước khi gọi html2canvas, tạm đổi ảnh VietQR từ URL mạng sang DataURL nội bộ để tránh lỗi CORS.
   */
  function swapQrToLocalForCapture(container) {
    const swapped = [];
    if (!container) return swapped;
    const imgs = container.querySelectorAll('img[data-local-qr]');
    imgs.forEach(img => {
      if (img.dataset.localQr && img.src !== img.dataset.localQr) {
        swapped.push({ img, prevSrc: img.src });
        img.src = img.dataset.localQr;
      }
    });
    return swapped;
  }

  function restoreQrAfterCapture(swapped) {
    for (const item of swapped) {
      item.img.src = item.prevSrc;
    }
  }

  /**
   * Vẽ mã vạch CODE128 (JsBarcode) và mã QR nhỏ 65x65px dẫn tới trang Gemini Gem.
   */
  function renderTrackingCodes(barcodeSvgSelector, qrContainerId, orderCode, customUrl) {
    const code = String(orderCode || 'TB000000').trim();
    const svgEl = typeof barcodeSvgSelector === 'string'
      ? document.querySelector(barcodeSvgSelector)
      : barcodeSvgSelector;

    if (svgEl && typeof global.JsBarcode !== 'undefined') {
      try {
        global.JsBarcode(svgEl, code, {
          format: 'CODE128',
          lineColor: '#111827',
          width: 1.4,
          height: 34,
          displayValue: true,
          fontSize: 11,
          margin: 2
        });
      } catch (e) {
        console.warn('JsBarcode error:', e);
      }
    }

    const qrDiv = document.getElementById(qrContainerId);
    if (qrDiv && typeof global.QRCode !== 'undefined') {
      qrDiv.innerHTML = '';
      const targetUrl = customUrl || CFG.TRACKING_GEM_URL;
      try {
        new global.QRCode(qrDiv, {
          text: targetUrl,
          width: 65,
          height: 65,
          colorDark: '#000000',
          colorLight: '#ffffff',
          correctLevel: global.QRCode.CorrectLevel.L
        });
      } catch (e) {
        console.warn('Tracking QR error:', e);
      }
    }
  }

  async function captureElementToCanvas(elementId) {
    const el = document.getElementById(elementId);
    if (!el) throw new Error('Không tìm thấy vùng cần chụp ảnh.');
    if (typeof global.html2canvas === 'undefined') {
      throw new Error('Thư viện html2canvas chưa được tải.');
    }
    const swapped = swapQrToLocalForCapture(el);
    // Đợi 1 frame để trình duyệt cập nhật ảnh local DataURL
    await new Promise(r => setTimeout(r, 60));
    try {
      const canvas = await global.html2canvas(el, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff'
      });
      return canvas;
    } finally {
      restoreQrAfterCapture(swapped);
    }
  }

  async function downloadElementImage(elementId, filename) {
    const canvas = await captureElementToCanvas(elementId);
    const link = document.createElement('a');
    link.download = filename || 'HoaDon.png';
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function shareElementImage(elementId, filename, shareTitle) {
    const canvas = await captureElementToCanvas(elementId);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const safeName = filename || 'HoaDon.png';

    if (blob && navigator.share && navigator.canShare) {
      const file = new File([blob], safeName, { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: shareTitle || 'Hóa đơn bán hàng',
            files: [file]
          });
          return true;
        } catch (err) {
          if (err && err.name === 'AbortError') return false;
          // Rơi xuống tải ảnh nếu share lỗi
        }
      }
    }

    // Fallback: tải ảnh về máy
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return false;
  }

  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      // Fallback bên dưới
    }
    window.prompt('Nhấn Ctrl+C (hoặc giữ chọn) để sao chép:', text);
    return true;
  }

  function downloadBlob(content, filename, mimeType) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  global.AppMedia = {
    generateLocalVietQRDataUrl,
    setVietQRImage,
    swapQrToLocalForCapture,
    restoreQrAfterCapture,
    renderTrackingCodes,
    captureElementToCanvas,
    downloadElementImage,
    shareElementImage,
    copyText,
    downloadBlob
  };
})(typeof window !== 'undefined' ? window : globalThis);
