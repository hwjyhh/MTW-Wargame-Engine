(function () {
  if (!window.MTSE) return;

  MTSE.defineMod({
    id: 'hide-radar-visual',
    name: '雷达圈显示开关',
    version: '1.0.0',
    setup(api) {
      window._showRadarCircles = true;

      // 快捷键：Ctrl + R 切换显示
      window.addEventListener('keydown', e => {
        if (e.ctrlKey && (e.key === 'r' || e.key === 'R')) {
          e.preventDefault(); // 阻止浏览器默认刷新
          window._showRadarCircles = !window._showRadarCircles;
          api.log(`📡 雷达圈视觉 ${window._showRadarCircles ? '开启' : '关闭'}`, 'lg-ok');
          if (typeof draw === 'function') draw();
        }
      });

      // S3 后雷达圈由 mods/radar 自己绘制，这里只翻转开关，由雷达模块读取
      // （window._showRadarCircles === false 时雷达模块跳过绘制）

      console.log('[hide-radar-visual] 雷达圈视觉开关已加载 (按 Ctrl + R 切换)');
    }
  });
})();