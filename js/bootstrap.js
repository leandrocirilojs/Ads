/*
 * bootstrap.js — carrega Three.js moderno + gerador de personagens
 * realistas (ara3d, dados CC0 do MakeHuman) e só então os scripts
 * clássicos do app. Se o CDN moderno falhar, volta ao Three.js r128
 * e a sala usa os personagens procedurais como reserva.
 */
const loadScript = (src) => new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = src;
  script.onload = resolve;
  script.onerror = () => reject(new Error('Falha ao carregar ' + src));
  document.body.appendChild(script);
});

try {
  const [THREE, ara, skeleton] = await Promise.all([
    import('three'),
    import('ara3d'),
    import('three/addons/utils/SkeletonUtils.js')
  ]);
  window.THREE = THREE;
  window.Ara3D = { createCharacter: ara.createCharacter };
  window.SkeletonUtils = skeleton;
} catch (error) {
  console.warn('Personagens realistas indisponíveis; usando reserva.', error);
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js');
}

for (const src of ['js/protocol.js', 'js/app.js', 'js/room3d.js', 'js/peer-room.js']) {
  await loadScript(src);
}
