// Plays the chosen video or animated image full-screen. The main process tells us when to pause
// (screen locked, or the tray's Pause item) so a hidden wallpaper doesn't burn CPU.
const params = new URLSearchParams(location.search);
const src = params.get('src');
const kind = params.get('kind');

let node;
if (kind === 'video') {
  node = document.createElement('video');
  node.muted = true;
  node.loop = true;
  node.autoplay = true;
  node.playsInline = true;
  node.src = src;
} else {
  node = document.createElement('img');
  node.alt = '';
  node.src = src;
}
node.className = 'wall';
document.body.appendChild(node);

window.bridge.onWallpaperPause((paused) => {
  if (kind === 'video') {
    if (paused) node.pause(); else node.play().catch(() => {});
  } else {
    // An animated image can't be paused; unloading it stops the animation and the decoding.
    node.src = paused ? '' : src;
    node.hidden = paused;
  }
});
