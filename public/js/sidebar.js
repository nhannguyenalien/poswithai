/**
 * sidebar.js — Sidebar dùng chung cho tất cả trang
 * Tự detect active theo URL hiện tại
 * Import và gọi initSidebar() trong mỗi trang
 */
import { renderUserInfo, logout } from "/js/auth.js";

const NAV = [
  { href: "/documents.html", icon: "📁", label: "Kho văn bản" },
  { href: "/doc-inbox.html", icon: "📥", label: "Khách gửi file" },
  { href: "/notices.html", icon: "📣", label: "Thông báo" },
  { href: "/legacy-invoices.html", icon: "🗃️", label: "Chứng từ POS cũ" },
  { href: "/dashboard.html",            icon: "📊", label: "Tổng quan" },
  { href: "/orders.html",           icon: "🧾", label: "Bán lẻ POS" },
  { href: "/orders-wholesale.html", icon: "📦", label: "Bán sỉ" },
  { href: "/orders-list.html",      icon: "📜", label: "Danh sách đơn" },
  { href: "/products.html",         icon: "🏷️", label: "Sản phẩm" },
  { href: "/print-labels.html",     icon: "🖨️", label: "In tem" },
  { href: "/inventory.html",        icon: "🗄️", label: "Kho hàng" },
  { href: "/customers.html",        icon: "👥", label: "Khách hàng" },
  { href: "/categories.html",       icon: "🗂️", label: "Danh mục" },
  { href: "/reports.html",          icon: "📈", label: "Báo cáo" },
  { href: "/import.html",           icon: "📥", label: "Import" },
  "divider",
  { href: "/gold-prices.html",      icon: "💰", label: "Giá Vàng" },
  { href: "/gold-orders.html",      icon: "📝", label: "Gia Công" },
  { href: "/gold-sales.html",       icon: "🧾", label: "HĐ lẻ / Gia công" },
  { href: "/customer-purchases", icon: "📦", label: "Hàng đã thu từ khách" },
  { href: "/gold-forms.html",       icon: "📑", label: "Phiếu gia công" },
  { href: "/gold-invoices.html",    icon: "📋", label: "HĐ Vàng" },
  { href: "/gold-debts.html",       icon: "💳", label: "Công nợ khách" },
  { href: "/api-tokens.html",       icon: "🔑", label: "API" },
  { href: "/api-docs.html",         icon: "📖", label: "Docs API / MCP" },
  { href: "/backup.html",           icon: "💾", label: "Sao lưu" },
  "divider",
  { href: "/settings.html",         icon: "⚙️", label: "Cài đặt" },
];

export function initSidebar() {
  const current = window.location.pathname;

  const items = NAV.map(item => {
    if (item === "divider") return `<li class="nav-item"><hr class="navbar-divider"/></li>`;
    const active = current === item.href || (current === "/" && item.href === "/dashboard.html")
      ? "active" : "";
    return `
      <li class="nav-item ${active}">
        <a class="nav-link" href="${item.href}">
          <span class="nav-link-icon">${item.icon}</span>
          <span class="nav-link-title">${item.label}</span>
        </a>
      </li>`;
  }).join("");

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
  if (aside) aside.innerHTML = html;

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
