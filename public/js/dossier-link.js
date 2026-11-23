// Nút "📁 Hồ sơ" dùng chung trên danh sách đơn / hoá đơn / gia công.
// Script thường (không phải module) để gọi được từ onclick trong HTML các trang cũ.
(function () {
  function headers() {
    var token = ""; try { token = localStorage.getItem("pos_token") || ""; } catch (e) {}
    return { "Content-Type": "application/json", Authorization: "Bearer " + token };
  }

  // Mở hồ sơ của giao dịch; chưa có thì server tự tạo (mỗi giao dịch đúng 1 hồ sơ).
  window.openDossierFor = async function (refType, refId, button) {
    if (button) button.disabled = true;
    try {
      var res = await fetch("/api/dossiers/for-ref", { method: "POST", headers: headers(), body: JSON.stringify({ ref_type: refType, ref_id: refId }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.message || ("Lỗi " + res.status));
      location.href = "/documents.html?dossier=" + encodeURIComponent(data.id);
    } catch (e) {
      alert(e.message);
      if (button) button.disabled = false;
    }
  };

  // Gọi sau khi vẽ lại bảng: gắn tiến độ "3/5" lên các nút có data-dossier-ref="loại:id".
  window.decorateDossierButtons = async function () {
    var buttons = [].slice.call(document.querySelectorAll("[data-dossier-ref]"));
    var groups = {};
    buttons.forEach(function (b) {
      var parts = b.getAttribute("data-dossier-ref").split(":");
      (groups[parts[0]] = groups[parts[0]] || []).push(parts.slice(1).join(":"));
    });
    for (var type in groups) {
      try {
        var res = await fetch("/api/dossiers/summary?ref_type=" + type + "&ids=" + encodeURIComponent(groups[type].join(",")), { headers: headers() });
        if (!res.ok) continue;
        var items = (await res.json()).items || {};
        buttons.forEach(function (b) {
          var parts = b.getAttribute("data-dossier-ref").split(":");
          if (parts[0] !== type) return;
          var s = items[parts.slice(1).join(":")];
          if (!s) return;
          var needs = s.required_total ? s.required_done + "/" + s.required_total : String(s.document_count);
          b.textContent = "📁 " + needs + (s.pending_count ? " ⏳" : "");
          b.className = b.className.replace(/btn-ghost-secondary|btn-outline-success/g, "") + (s.required_total && s.required_done >= s.required_total ? " btn-outline-success" : " btn-ghost-secondary");
        });
      } catch (e) { /* tiện ích hiển thị, lỗi mạng không ảnh hưởng trang chính */ }
    }
  };
})();
