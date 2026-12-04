/**
 * FoodRescue Waste Reduction Analytics Charts (Chart.js)
 */
window.FoodRescueCharts = (function () {
  let trendChart = null;
  let statusChart = null;

  function render(analytics) {
    if (!window.Chart || !analytics) return;

    const trendCanvas = document.getElementById("rescueTrendChart");
    const statusCanvas = document.getElementById("statusBreakdownChart");

    if (trendChart) { trendChart.destroy(); trendChart = null; }
    if (statusChart) { statusChart.destroy(); statusChart = null; }

    if (trendCanvas) {
      const points = analytics.daily_trend || [];
      const labels = points.length ? points.map((p) => p.date) : ["No collections yet"];
      const values = points.length ? points.map((p) => p.kg) : [0];

      trendChart = new Chart(trendCanvas, {
        type: "bar",
        data: {
          labels,
          datasets: [{
            label: "Rescued Food (kg)",
            data: values,
            backgroundColor: "#1f7a53",
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, grid: { color: "#eef3ef" } },
            x: { grid: { display: false } }
          }
        }
      });
    }

    if (statusCanvas) {
      const sc = analytics.status_counts || {};
      statusChart = new Chart(statusCanvas, {
        type: "doughnut",
        data: {
          labels: ["Available", "Requested", "Approved", "Collected", "Expired", "Cancelled"],
          datasets: [{
            data: [
              sc.available || 0,
              sc.requested || 0,
              sc.approved || 0,
              sc.collected || 0,
              sc.expired || 0,
              sc.cancelled || 0
            ],
            backgroundColor: ["#1f7a53", "#e2a23b", "#2d6fa8", "#145338", "#c86d63", "#9aa8a0"],
            borderWidth: 0
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } }
          }
        }
      });
    }
  }

  return { render };
})();
