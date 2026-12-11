(function () {
  try {
    var stored = localStorage.getItem("filament-match-theme");
    var theme = stored === "light" || stored === "dark" ? stored : "dark";
    document.documentElement.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#141414" : "#f5f5f5");
  } catch (error) {
    document.documentElement.dataset.theme = "dark";
  }
})();
