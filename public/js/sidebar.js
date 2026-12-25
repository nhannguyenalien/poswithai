/**
 * sidebar.js — Sidebar dùng chung cho tất cả trang
 * Tự detect active theo URL hiện tại
 * Import và gọi initSidebar() trong mỗi trang
 */
import { renderUserInfo, logout } from "/js/auth.js";

const OVERVIEW = { href: "/dashboard.html",            icon: "📊", label: "Tổng quan" };

const NAV_GROUPS = [
  { label: "Bán hàng", icon: "🧾", links: [
    { href: "/orders.html",           icon: "🧾", label: "Bán lẻ POS" },
    { href: "/orders-wholesale.html", icon: "📦", label: "Bán sỉ" },
    { href: "/orders-list.html",      icon: "📜", label: "Danh sách đơn" },
  ] },
  { label: "Hàng hóa & Kho", icon: "📦", links: [
    { href: "/products.html",         icon: "🏷️", label: "Sản phẩm" },
    { href: "/inventory.html",        icon: "🗄️", label: "Kho hàng" },
    { href: "/categories.html",       icon: "🗂️", label: "Danh mục" },
    { href: "/print-labels.html",     icon: "🖨️", label: "In tem" },
    { href: "/import.html",           icon: "📥", label: "Import" },
  ] },
  { label: "Khách hàng", icon: "👥", links: [
    { href: "/customers.html",        icon: "👥", label: "Khách hàng" },
    { href: "/gold-debts.html",       icon: "💳", label: "Công nợ khách" },
  ] },
  { label: "Vàng bạc & Gia công", icon: "💰", links: [
    { href: "/gold-boards.html", icon: "📺", label: "Bảng giá và lịch sử" },
    { href: "/gold-prices.html",      icon: "💰", label: "Giá Vàng" },
    { href: "/gold-orders.html",      icon: "📝", label: "Gia Công" },
    { href: "/gold-sales.html",       icon: "🧾", label: "HĐ lẻ / Gia công" },
    { href: "/customer-purchases", icon: "📦", label: "Hàng đã thu từ khách" },
    { href: "/gold-forms.html",       icon: "📑", label: "Phiếu gia công" },
    { href: "/gold-invoices.html",    icon: "📋", label: "HĐ Vàng" },
  ] },
  { label: "Báo cáo & Hồ sơ", icon: "📁", links: [
    { href: "/reports.html",          icon: "📈", label: "Báo cáo" },
    { href: "/documents.html", icon: "📁", label: "Kho văn bản" },
    { href: "/doc-inbox.html", icon: "📥", label: "Khách gửi file" },
    { href: "/notices.html", icon: "📣", label: "Thông báo" },
    { href: "/legacy-invoices.html", icon: "🗃️", label: "Chứng từ POS cũ" },
  ] },
  { label: "Hệ thống", icon: "⚙️", links: [
    { href: "/settings.html",         icon: "⚙️", label: "Cài đặt" },
    { href: "/api-tokens.html",       icon: "🔑", label: "API" },
    { href: "/api-docs.html",         icon: "📖", label: "Docs API / MCP" },
    { href: "/backup.html",           icon: "💾", label: "Sao lưu" },
  ] },
];

export function initSidebar() {
  const normalizePath = path => path.replace(/\/$/, "").replace(/\.html$/, "");
  const current = normalizePath(window.location.pathname) || "/dashboard";
  const isActive = item => normalizePath(item.href) === current;
  const renderLink = item => {
    const active = isActive(item);
    return `
      <li class="nav-item ${active ? "active" : ""}">
        <a class="nav-link" href="${item.href}" ${active ? 'aria-current="page"' : ""}>
          <span class="nav-link-icon">${item.icon}</span>
          <span class="nav-link-title">${item.label}</span>
        </a>
      </li>`;
  };

  const items = renderLink(OVERVIEW) + NAV_GROUPS.map(group => `
    <li class="pos-nav-group">
      <details ${group.links.some(isActive) ? "open" : ""}>
        <summary class="pos-nav-group-label">
          <span class="nav-link-icon" aria-hidden="true">${group.icon}</span>
          <span class="flex-fill">${group.label}</span>
        </summary>
        <ul class="pos-nav-children">${group.links.map(renderLink).join("")}</ul>
      </details>
    </li>`).join("");

  const html = `
    <div class="container-fluid">
      <button class="navbar-toggler" type="button"
        data-bs-toggle="collapse" data-bs-target="#sidebar-menu">
        <span class="navbar-toggler-icon"></span>
      </button>
      <h1 class="navbar-brand navbar-brand-autodark">
        <a href="/dashboard.html">🏪 POS</a>
      </h1>
      <div class="collapse navbar-collapse" id="sidebar-menu">
        <div id="sidebar-language-slot" class="px-3 pt-3 pb-2">
          <div id="pos-language-switcher" class="is-sidebar" data-no-i18n>
            <label for="pos-language-select" title="Ngôn ngữ">🌐</label>
            <select id="pos-language-select" aria-label="Ngôn ngữ">
              <option value="vi">🇻🇳 Tiếng Việt</option>
              <option value="en">🇬🇧 English</option>
              <option value="fr">🇫🇷 Français</option>
              <option value="ja">🇯🇵 日本語</option>
              <option value="ko">🇰🇷 한국어</option>
              <option value="es">🇪🇸 Español</option>
            </select>
          </div>
        </div>
        <ul class="navbar-nav pt-lg-3">${items}</ul>
        <div class="mt-auto pb-3 px-3 border-top pt-3">
          <div class="d-flex align-items-center gap-2">
            <div class="flex-fill fw-medium" id="user-name">...</div>
            <button class="btn btn-sm btn-ghost-light" id="btn-logout">↩</button>
          </div>
        </div>
      </div>
    </div>`;

  // Inject vào thẻ <aside> có sẵn trong trang
  const aside = document.querySelector("aside.navbar-vertical");
  if (aside) {
    aside.innerHTML = html;
    if (!document.querySelector('link[href="/css/sidebar-groups.css"]')) {
      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = "/css/sidebar-groups.css";
      document.head.append(stylesheet);
    }
  }

  // Số phiếu khách gửi đang chờ duyệt, hiện ngay trên menu. Lỗi (không có quyền, mất mạng) thì bỏ qua.
  const inbox = aside?.querySelector('a[href="/doc-inbox.html"] .nav-link-title');
  const token = localStorage.getItem("pos_token");
  if (inbox && token) {
    fetch("/api/doc-submissions?count=1", { headers: { Authorization: `Bearer ${token}` } })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!data?.new) return;
        const badge = document.createElement("span");
        badge.className = "badge bg-orange text-white ms-2";
        badge.textContent = data.new;
        inbox.append(badge);
      })
      .catch(() => {});
  }

  // Đưa bộ chọn ngôn ngữ vào thanh menu sau khi sidebar được render.
  window.i18n?.mountSelector?.();

  // Setup logout
  renderUserInfo();
  document.getElementById("btn-logout")?.addEventListener("click", logout);
}
