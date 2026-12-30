import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SSRPass } from 'three/addons/postprocessing/SSRPass.js';

const host = document.querySelector('#viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#aec0c2');
scene.fog = new THREE.FogExp2('#bdc5b5', 0.00145);
const camera = new THREE.PerspectiveCamera(57, innerWidth / innerHeight, 0.1, 1600);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
host.appendChild(renderer.domElement);

const ambient = new THREE.HemisphereLight(0xdce5df, 0x59624d, 1.7);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffe4bd, 3.25);
sun.position.set(-150, 230, 95);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -155; sun.shadow.camera.right = 155;
sun.shadow.camera.top = 155; sun.shadow.camera.bottom = -155;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 520;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.035;
scene.add(sun);
sun.target.position.set(0, 0, 0); scene.add(sun.target);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const ssr = new SSRPass({ renderer, scene, camera, width: innerWidth, height: innerHeight, groundReflector: null, selects: null });
ssr.thickness = 0.018;
ssr.maxDistance = 42;
ssr.opacity = 0.36;
ssr.fresnel = true;
composer.addPass(ssr);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.34, 0.62, 0.83);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const clock = new THREE.Clock();
const colliders = [];
const particles = [];
const keys = new Set();
const tmpObj = new THREE.Object3D();
const clamp = THREE.MathUtils.clamp;
const rand = (a, b) => a + Math.random() * (b - a);
let elapsed = 0, impactCount = 0, damage = 0, toastTimer = 0, cameraMode = 0;

const car = {
  root: new THREE.Group(), speed: 0, yaw: 0, steer: 0, health: 100,
  position: new THREE.Vector3(0, 0, 0), velocity: new THREE.Vector3(),
  start: new THREE.Vector3(0, 0, 0), startYaw: 0, wheelGroups: [], wheelSpin: 0
};
scene.add(car.root);

function makeTexture(size, painter) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'); painter(ctx, size);
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
}
function groundTextures() {
  const diffuse = makeTexture(256, (ctx, s) => {
    ctx.fillStyle = '#777f55'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = Math.random() * 1.8 + .3;
      ctx.fillStyle = Math.random() > .5 ? 'rgba(199,182,123,.22)' : 'rgba(33,63,38,.19)';
      ctx.fillRect(x, y, r, r * (Math.random() * 2 + .5));
    }
  }); diffuse.repeat.set(95, 95);
  const normal = makeTexture(128, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    for (let i = 0; i < img.data.length; i += 4) { const n = 126 + Math.random() * 8; img.data[i] = n; img.data[i + 1] = n + 4; img.data[i + 2] = 255; img.data[i + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  }); normal.colorSpace = THREE.NoColorSpace; normal.repeat.set(36, 36); return { diffuse, normal };
}
const groundTex = groundTextures();
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800), new THREE.MeshStandardMaterial({ map: groundTex.diffuse, normalMap: groundTex.normal, normalScale: new THREE.Vector2(.22, .22), roughness: .96, metalness: 0 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.position.y = -.08; scene.add(ground);

function addMesh(geometry, material, position, parent = scene, cast = true, receive = true) {
  const m = new THREE.Mesh(geometry, material); m.position.set(...position); m.castShadow = cast; m.receiveShadow = receive; parent.add(m); return m;
}
function addCollider(x, z, radius, type = 'solid', mesh = null) { colliders.push({ x, z, radius, type, mesh }); }

function buildCar() {
  const normal = makeTexture(96, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const i = (y * s + x) * 4, n = 127 + Math.sin(x * .35 + Math.sin(y * .15) * 2) * 9 + (Math.random() - .5) * 4; img.data[i] = n; img.data[i + 1] = 128 + Math.cos(y * .31) * 6; img.data[i + 2] = 250; img.data[i + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  }); normal.colorSpace = THREE.NoColorSpace; normal.wrapS = normal.wrapT = THREE.RepeatWrapping; normal.repeat.set(2, 2);
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xc3d65f, metalness: .57, roughness: .27, clearcoat: .88, clearcoatRoughness: .18, normalMap: normal, normalScale: new THREE.Vector2(.22, .22) });
  const dark = new THREE.MeshStandardMaterial({ color: 0x182322, metalness: .48, roughness: .33 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x72a6a2, metalness: .18, roughness: .11, clearcoat: 1, transparent: true, opacity: .74, side: THREE.DoubleSide });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x171a18, roughness: .83 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0xb9c0b1, metalness: .82, roughness: .23 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf6e8bc, emissive: 0xe8bb69, emissiveIntensity: .55, roughness: .18 });
  const red = new THREE.MeshStandardMaterial({ color: 0xbf4333, emissive: 0x63120a, emissiveIntensity: .35, roughness: .22 });
  const shell = new THREE.Group(); car.root.add(shell);
  addMesh(new THREE.BoxGeometry(2.02, .48, 4.05), paint, [0, .72, 0], shell);
  addMesh(new THREE.BoxGeometry(1.98, .2, 1.22), paint, [0, .99, -1.36], shell);
  addMesh(new THREE.BoxGeometry(1.9, .24, .83), paint, [0, .97, 1.48], shell);
  // Faceted hatchback cabin: a low, tapered prism gives the shell a hand-modelled silhouette.
  const cabinGeo = new THREE.BufferGeometry();
  const v = new Float32Array([-.86,.92,-.76, .86,.92,-.76, -.86,.92,.88, .86,.92,.88, -.67,1.72,-.37, .67,1.72,-.37, -.67,1.72,.48, .67,1.72,.48]);
  cabinGeo.setAttribute('position', new THREE.BufferAttribute(v, 3));
  cabinGeo.setIndex([0,1,5,0,5,4, 3,2,6,3,6,7, 0,4,6,0,6,2, 1,3,7,1,7,5, 4,5,7,4,7,6, 0,2,3,0,3,1]); cabinGeo.computeVertexNormals();
  addMesh(cabinGeo, dark, [0,0,0], shell);
  // Windshield, rear glass, and side windows.
  const pane = (points, material = glass) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3)); g.setIndex([0,1,2,0,2,3]); g.computeVertexNormals(); addMesh(g, material, [0,0,0], shell, false, false); };
  pane([[-.69,1.02,-.75],[.69,1.02,-.75],[.53,1.64,-.36],[-.53,1.64,-.36]]);
  pane([[-.53,1.64,.49],[.53,1.64,.49],[.75,1.02,.87],[-.75,1.02,.87]]);
  pane([[-.865,1.03,-.68],[-.69,1.05,-.73],[-.53,1.61,-.35],[-.66,1.61,-.29]]);
  pane([[.69,1.05,-.73],[.865,1.03,-.68],[.66,1.61,-.29],[.53,1.61,-.35]]);
  pane([[-.66,1.61,-.28],[-.53,1.64,-.25],[-.53,1.64,.42],[-.66,1.61,.46]]);
  pane([[.53,1.64,-.25],[.66,1.61,-.28],[.66,1.61,.46],[.53,1.64,.42]]);
  // Roof insert and rugged bumpers.
  addMesh(new THREE.BoxGeometry(1.28, .09, .8), paint, [0, 1.73, .02], shell);
  addMesh(new THREE.BoxGeometry(2.12, .17, .18), dark, [0, .56, -2.03], shell);
  addMesh(new THREE.BoxGeometry(2.12, .17, .18), dark, [0, .56, 2.03], shell);
  addMesh(new THREE.BoxGeometry(1.05, .055, .11), dark, [0, .74, -2.14], shell, false);
  addMesh(new THREE.BoxGeometry(.82, .04, .1), dark, [0, .75, 2.13], shell, false);
  // Lights, grille, mirrors, rocker panels and roof rails.
  for (const x of [-.68, .68]) {
    addMesh(new THREE.BoxGeometry(.39,.15,.045), lamp, [x,.89,-2.04], shell, false);
    addMesh(new THREE.BoxGeometry(.36,.12,.045), red, [x,.86,2.04], shell, false);
    const mirror = addMesh(new THREE.BoxGeometry(.23,.13,.28), paint, [x * 1.34,1.14,-.57], shell); mirror.rotation.y = x < 0 ? -.16 : .16;
    addMesh(new THREE.BoxGeometry(.08,.16,1.23), dark, [x * 1.08,.54,.05], shell);
    addMesh(new THREE.BoxGeometry(.045,.045,1.45), alloy, [x * .73,1.78,.02], shell, false);
  }
  for (let i=0;i<5;i++) addMesh(new THREE.BoxGeometry(.11,.23,.025), alloy, [-.28+i*.14,.76,-2.045], shell, false);
  // Four detailed tires, brake discs and hubs.
  const tireGeo = new THREE.CylinderGeometry(.39,.39,.3,20,1);
  const hubGeo = new THREE.CylinderGeometry(.205,.205,.315,12);
  const discGeo = new THREE.CylinderGeometry(.27,.27,.31,16);
  for (const x of [-1.04, 1.04]) for (const z of [-1.34, 1.37]) {
    const pivot = new THREE.Group(); pivot.position.set(x,.39,z); car.root.add(pivot); car.wheelGroups.push({ pivot, front: z < 0 });
    const tire = addMesh(tireGeo,rubber,[0,0,0],pivot); tire.rotation.z = Math.PI/2;
    const disc = addMesh(discGeo,dark,[x < 0 ? .06 : -.06,0,0],pivot,false); disc.rotation.z = Math.PI/2;
    const hub = addMesh(hubGeo,alloy,[x < 0 ? .09 : -.09,0,0],pivot); hub.rotation.z = Math.PI/2;
    const center = addMesh(new THREE.CylinderGeometry(.075,.075,.33,12),dark,[x < 0 ? .1 : -.1,0,0],pivot,false); center.rotation.z = Math.PI/2;
    for (let s=0;s<5;s++) { const spoke=addMesh(new THREE.BoxGeometry(.028,.28,.025),dark,[x < 0 ? .101 : -.101,0,0],pivot,false); spoke.rotation.x=s*Math.PI/5; }
  }
  // Small roof-mounted roll hoop.
  const barGeo = new THREE.TorusGeometry(.5,.035,6,24,Math.PI);
  const hoop = addMesh(barGeo,dark,[0,1.82,.15],shell,false); hoop.rotation.z=Math.PI;
}

function buildPlayground() {
  const pad = new THREE.Mesh(new THREE.CircleGeometry(104, 128), new THREE.MeshStandardMaterial({ color: 0x82877b, roughness: .88, metalness: .05 }));
  pad.rotation.x = -Math.PI / 2; pad.position.y = -.035; pad.receiveShadow = true; scene.add(pad);
  const asphaltTex = makeTexture(256, (ctx,s) => { ctx.fillStyle='#343a38';ctx.fillRect(0,0,s,s);for(let i=0;i<2500;i++){const k=Math.random()*28+45;ctx.fillStyle=`rgba(${k},${k+2},${k},${Math.random()*.3})`;ctx.fillRect(Math.random()*s,Math.random()*s,Math.random()*2+1,Math.random()*2+1);} }); asphaltTex.repeat.set(5,5);
  const roadMat = new THREE.MeshStandardMaterial({ map:asphaltTex, color:0xc1c3b8, roughness:.87, metalness:.04 });
  const road = new THREE.Mesh(new THREE.RingGeometry(47,63,160),roadMat);road.rotation.x=-Math.PI/2;road.position.y=-.012;road.receiveShadow=true;scene.add(road);
  const lineMat = new THREE.MeshStandardMaterial({color:0xd7d1a7,roughness:.75});
  for(const r of [48.3,61.7]) { const line=new THREE.Mesh(new THREE.TorusGeometry(r,.13,4,180),lineMat);line.rotation.x=Math.PI/2;line.position.y=.015;scene.add(line); }
  const dashMat = new THREE.MeshStandardMaterial({color:0xe1dfca,roughness:.7});
  for(let i=0;i<80;i++) { const a=i*Math.PI*2/80; const m=addMesh(new THREE.BoxGeometry(.16,.025,1.05),dashMat,[Math.sin(a)*55,.014,Math.cos(a)*55],scene,false);m.rotation.y=-a; }
  // Low-profile concrete impact apron and a perimeter of modular crash barriers.
  const barrierMat=new THREE.MeshStandardMaterial({color:0xe4e0d4,roughness:.68});
  const stripeMat=new THREE.MeshStandardMaterial({color:0xd7a747,roughness:.52});
  for(let i=0;i<28;i++) { const a=i*Math.PI*2/28, r=67; const b=addMesh(new THREE.BoxGeometry(7,.95,1.05),barrierMat,[Math.sin(a)*r,.48,Math.cos(a)*r]);b.rotation.y=-a;addCollider(b.position.x,b.position.z,3.5,'solid',b);const stripe=addMesh(new THREE.BoxGeometry(7.02,.2,1.08),stripeMat,[0,.2,0],b,false); }
  // A broad concrete skid pad, tire marks, and directional inlaid graphics.
  const decalMat=new THREE.MeshBasicMaterial({color:0xb9baaa,transparent:true,opacity:.23,side:THREE.DoubleSide});
  for(let i=0;i<14;i++){const a=i*Math.PI*2/14;const m=addMesh(new THREE.RingGeometry(22+i*.95,22.1+i*.95,100),decalMat,[0,.009,0],scene,false,false);m.rotation.x=-Math.PI/2;}
  const rampMat=new THREE.MeshStandardMaterial({color:0x6c7770,roughness:.8,metalness:.1});
  const rampEdge=new THREE.MeshStandardMaterial({color:0xd1b65d,roughness:.56});
  function makeRamp(x,z,width=9,length=13,rotation=0){
    const g=new THREE.BufferGeometry();const p=[-width/2,0,length/2,width/2,0,length/2,-width/2,0,-length/2,width/2,0,-length/2,-width/2,3.2,-length/2,width/2,3.2,-length/2];
    g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setIndex([0,1,2,1,3,2,2,3,5,2,5,4,0,2,4,1,5,3,0,4,5,0,5,1]);g.computeVertexNormals();
    const root=new THREE.Group();root.position.set(x,0,z);root.rotation.y=rotation;scene.add(root);addMesh(g,rampMat,[0,0,0],root);addCollider(x,z,Math.max(width,length)*.52,'ramp',root);
    for(const side of [-1,1]){const rail=addMesh(new THREE.BoxGeometry(.22,.14,length),rampEdge,[side*(width/2-.12),.16,0],root);}
  }
  makeRamp(0,-38,10,15,0);makeRamp(-41,4,8,12,Math.PI/2);makeRamp(41,2,8,12,-Math.PI/2);
  // Shipping containers and stunt obstacles arranged around the free-drive zone.
  const containerMat=new THREE.MeshStandardMaterial({color:0x647d78,roughness:.74,metalness:.35});
  const orangeMat=new THREE.MeshStandardMaterial({color:0xc27042,roughness:.69,metalness:.23});
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4+.2,x=Math.sin(a)*31,z=Math.cos(a)*31,mat=i%2?containerMat:orangeMat;
    const c=addMesh(new THREE.BoxGeometry(5.2,2.8,2.5),mat,[x,1.4,z]);c.rotation.y=-a*.45;addCollider(x,z,2.8,'solid',c);
    for(let k=0;k<7;k++){const rib=addMesh(new THREE.BoxGeometry(.05,2.55,.035),new THREE.MeshStandardMaterial({color:i%2?0x81958d:0xd08b5a,roughness:.72}),[(k-3)*.69,0,1.27],c,false);}
  }
  const barrelGeo=new THREE.CylinderGeometry(.48,.48,1.2,12);
  const barrelMat=new THREE.MeshStandardMaterial({color:0xe0983c,roughness:.55,metalness:.17});
  const barrelDark=new THREE.MeshStandardMaterial({color:0x35413b,roughness:.75});
  const barrelPositions=[[-12,-21],[-9,-21],[-6,-21],[13,-19],[16,-19],[19,-19],[-19,10],[-19,14],[-19,18],[20,18],[20,22],[20,26],[8,38],[12,38],[16,38],[-14,39],[-18,39],[-22,39]];
  for(const [x,z] of barrelPositions){const b=addMesh(barrelGeo,barrelMat,[x,.61,z]);addCollider(x,z,.78,'barrel',b);for(const y of [.27,.79])addMesh(new THREE.CylinderGeometry(.492,.492,.12,12),barrelDark,[0,y,0],b,false);}
  // Breakable traffic cones and scattered tire stacks.
  const coneGeo=new THREE.ConeGeometry(.42,1.18,12);const coneMat=new THREE.MeshStandardMaterial({color:0xe46f3a,roughness:.57});
  for(let i=0;i<18;i++){const x=rand(-42,42),z=rand(-45,45);if(Math.hypot(x,z)<16)continue;const c=addMesh(coneGeo,coneMat,[x,.62,z]);addCollider(x,z,.5,'cone',c);}
  const tireStackMat=new THREE.MeshStandardMaterial({color:0x242826,roughness:.91});
  for(const [x,z] of [[-29,-10],[29,-10],[-28,27],[29,28]])for(let j=0;j<3;j++){const t=addMesh(new THREE.TorusGeometry(.73,.24,8,16),tireStackMat,[x,.45+j*.41,z]);t.rotation.x=Math.PI/2;}
  // Floodlight standards make long late-afternoon shadows.
  const poleMat=new THREE.MeshStandardMaterial({color:0x4b5750,metalness:.6,roughness:.4});
  const floodLampMat=new THREE.MeshStandardMaterial({color:0xf6e8bc,emissive:0xe8bb69,emissiveIntensity:.55,roughness:.18});
  for(const [x,z] of [[-79,-79],[79,-79],[-79,79],[79,79]]){addMesh(new THREE.CylinderGeometry(.18,.27,13,10),poleMat,[x,6.5,z]);addMesh(new THREE.BoxGeometry(1.5,.25,.7),barrelDark,[x,13,z]);addMesh(new THREE.BoxGeometry(1.2,.09,.48),floodLampMat,[x,12.82,z],scene,false);}
}

function buildForest() {
  const count=23000, trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(.12,.2,1,6),new THREE.MeshStandardMaterial({color:0xffffff,roughness:1}),count);
  const geos=[new THREE.ConeGeometry(.5,1,7),new THREE.ConeGeometry(.5,1,9),new THREE.SphereGeometry(.5,7,5)];
  const foliageMats=geos.map((g,i)=>new THREE.InstancedMesh(g,new THREE.MeshStandardMaterial({color:0xffffff,roughness:.92}),count));
  trunks.instanceMatrix.setUsage(THREE.StaticDrawUsage);foliageMats.forEach(m=>m.instanceMatrix.setUsage(THREE.StaticDrawUsage));
  const canopyColors=[0x566e45,0x6a784b,0x7e8755,0x455f47,0x75875b,0x8b895c];
  const barkColors=[0x584537,0x6c5140,0x725c43];
  let ids=[0,0,0];
  for(let i=0;i<count;i++){
    const angle=Math.random()*Math.PI*2, radius=Math.sqrt(rand(105*105,730*730));
    const x=Math.sin(angle)*radius+rand(-3,3), z=Math.cos(angle)*radius+rand(-3,3), h=rand(5.1,10.8), r=rand(1.5,3.15), kind=Math.random()<.66?0:(Math.random()<.7?1:2), yaw=rand(0,Math.PI*2);
    tmpObj.position.set(x,h*.34,z);tmpObj.rotation.set(0,yaw,0);tmpObj.scale.set(rand(.85,1.2),h*.74,rand(.85,1.2));tmpObj.updateMatrix();trunks.setMatrixAt(i,tmpObj.matrix);trunks.setColorAt(i,new THREE.Color(barkColors[Math.floor(Math.random()*barkColors.length)]));
    const index=ids[kind]++, mesh=foliageMats[kind];
    tmpObj.position.set(x,h*.7,z);tmpObj.rotation.set(0,yaw,0);tmpObj.scale.set(r,h*.65,r);tmpObj.updateMatrix();mesh.setMatrixAt(index,tmpObj.matrix);mesh.setColorAt(index,new THREE.Color(canopyColors[Math.floor(Math.random()*canopyColors.length)]));
  }
  trunks.count=count;trunks.computeBoundingSphere();trunks.castShadow=false;trunks.receiveShadow=true;scene.add(trunks);
  for(let i=0;i<3;i++){foliageMats[i].count=ids[i];foliageMats[i].computeBoundingSphere();foliageMats[i].castShadow=false;foliageMats[i].receiveShadow=true;scene.add(foliageMats[i]);}
}
function buildClouds() {
  const map=makeTexture(256,(ctx,s)=>{
    ctx.clearRect(0,0,s,s);
    const puffs=[[.5,.5,.31],[.3,.58,.21],[.7,.57,.25],[.43,.36,.21],[.64,.34,.19],[.2,.47,.12],[.8,.48,.14]];
    for(const [x,y,r] of puffs){const g=ctx.createRadialGradient(x*s,y*s,0,x*s,y*s,r*s);g.addColorStop(0,'rgba(255,255,255,.78)');g.addColorStop(.48,'rgba(255,255,255,.53)');g.addColorStop(1,'rgba(255,255,255,0)');ctx.fillStyle=g;ctx.fillRect(0,0,s,s);}
  });
  const material=new THREE.SpriteMaterial({map,color:0xfff9e9,transparent:true,opacity:.52,depthWrite:false,fog:true});
  for(let i=0;i<30;i++){
    const group=new THREE.Group(), x=rand(-690,690),z=rand(-690,690), y=rand(105,155);group.position.set(x,y,z);scene.add(group);
    const puffs=2+Math.floor(Math.random()*3);
    for(let p=0;p<puffs;p++){
      const sprite=new THREE.Sprite(material);const w=rand(65,130),h=w*rand(.36,.62);sprite.scale.set(w,h,1);sprite.position.set(rand(-48,48),rand(-9,9),rand(-30,30));group.add(sprite);
    }
    group.userData.drift=rand(.45,1.2);group.userData.startX=x;
  }
}

function spawnBurst(position, amount, color, intensity = 1) {
  const material=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.94,toneMapped:false});
  for(let i=0;i<amount;i++){
    const size=rand(.045,.12)*intensity, mesh=new THREE.Mesh(new THREE.OctahedronGeometry(size,0),material);
    mesh.position.copy(position);mesh.castShadow=false;scene.add(mesh);
    particles.push({mesh,velocity:new THREE.Vector3(rand(-1,1),rand(.25,2.4)*intensity,rand(-1,1)).normalize().multiplyScalar(rand(2.5,11)*intensity),life:rand(.32,.85),maxLife:.85});
  }
  while(particles.length>220){const p=particles.shift();scene.remove(p.mesh);p.mesh.geometry.dispose();}
}

function collideAndDamage(oldX, oldZ) {
  for(const c of colliders){
    const dx=car.position.x-c.x,dz=car.position.z-c.z,d=Math.hypot(dx,dz),limit=c.radius+1.18;
    if(c.type==='ramp'){
      if(d<limit&&car.speed>7&&car.verticalSpeed<1.8&&!c.cooldown){car.verticalSpeed=clamp(car.speed*.23,2.5,8.5);car.speed*=.93;c.cooldown=1.2;spawnBurst(car.root.position.clone().add(new THREE.Vector3(0,.2,0)),8,0xd1dfca,.45);}
      if(c.cooldown)c.cooldown=Math.max(0,c.cooldown-.016);
      continue;
    }
    if(d>=limit)continue;
    if(c.type==='cone'||c.type==='barrel'){
      if(Math.abs(car.speed)>2.3){if(c.mesh)c.mesh.visible=false;c.radius=0;const n=Math.min(1,Math.abs(car.speed)/23);damage=clamp(damage+(c.type==='barrel'?2.6:1.1)*n,0,100);impactCount++;spawnBurst(new THREE.Vector3(c.x,.8,c.z),c.type==='barrel'?18:8,c.type==='barrel'?0xf0a34a:0xe6d37c,n+.35);showToast(c.type==='barrel'?'OBJECT STRUCK':'CONE HIT');}
      continue;
    }
    if(Math.abs(car.speed)>1.2){
      const nx=dx/(d||1),nz=dz/(d||1);car.position.x=c.x+nx*limit;car.position.z=c.z+nz*limit;
      const hit=Math.abs(car.speed);damage=clamp(damage+hit*.72,0,100);impactCount++;car.speed*=-.31;car.yaw+=((Math.random()-.5)*.3);car.verticalSpeed=Math.max(car.verticalSpeed,Math.min(hit*.13,2.3));
      if(c.mesh){c.mesh.rotation.x+=rand(-.035,.035);c.mesh.rotation.z+=rand(-.025,.025);}
      spawnBurst(new THREE.Vector3(car.position.x,.8,car.position.z),Math.min(30,8+Math.floor(hit)),0xffc976,clamp(hit/16,.5,1.6));showToast(hit>12?'HARD IMPACT':'CONTACT');
    }else{car.position.x=oldX;car.position.z=oldZ;car.speed=0;}
  }
}
function showToast(label){const toast=document.querySelector('#toast');toast.querySelector('b').textContent=label;toast.querySelector('small').textContent='Vehicle damage sustained';toast.classList.add('show');toastTimer=1.65;}
function resetCar(){
  car.position.copy(car.start);car.speed=0;car.velocity.set(0,0,0);car.yaw=car.startYaw;car.verticalSpeed=0;car.height=0;damage=0;impactCount=0;
  for(const c of colliders)if(c.type==='cone'||c.type==='barrel'){c.radius=c.type==='cone'?.5:.78;if(c.mesh)c.mesh.visible=true;}
  car.root.position.set(car.position.x,0,car.position.z);car.root.rotation.set(0,car.yaw,0);
  document.querySelector('#toast').classList.remove('show');updateHUD(0);
}
function updateHUD(speed){
  const kmh=Math.round(Math.abs(speed)*3.6);document.querySelector('#speed').textContent=String(kmh).padStart(3,'0');
  document.querySelector('#speed-fill').style.width=`${clamp(kmh/180*100,0,100)}%`;
  document.querySelector('#condition').textContent=String(Math.max(0,Math.round(100-damage))).padStart(2,'0');
  document.querySelector('#damage-fill').style.width=`${damage}%`;
  document.querySelector('#impact-count').textContent=String(impactCount).padStart(2,'0');
  const throttle=keys.has('w')||keys.has('arrowup'),brake=keys.has('s')||keys.has('arrowdown');
  document.querySelector('#engine-state').textContent=throttle?'THROTTLE':brake?'REVERSE':Math.abs(speed)>.5?'COAST':'IDLE';
  document.querySelector('#coords').textContent=`${car.position.x.toFixed(1).padStart(5,'0')} / ${car.position.z.toFixed(1).padStart(5,'0')}`;
}

function frame() {
  requestAnimationFrame(frame);
  const dt=Math.min(clock.getDelta(),.045);elapsed+=dt;
  const forward=new THREE.Vector3(Math.sin(car.yaw),0,-Math.cos(car.yaw));
  const throttle=keys.has('w')||keys.has('arrowup'), reverse=keys.has('s')||keys.has('arrowdown');
  const steer=(keys.has('d')||keys.has('arrowright')?1:0)-(keys.has('a')||keys.has('arrowleft')?1:0);
  const handbrake=keys.has(' ');
  if(throttle){car.speed+=19.5*dt;}
  if(reverse){if(car.speed>1.5)car.speed-=29*dt;else car.speed-=11*dt;}
  if(!throttle&&!reverse)car.speed*=Math.exp(-(handbrake?3.8:.68)*dt);
  car.speed=clamp(car.speed,-16,52);
  car.steer=THREE.MathUtils.damp(car.steer,steer,7.5,dt);
  const grip=handbrake?.66:1;
  const turnRate=(.18+Math.min(Math.abs(car.speed)*.034,.98))*car.steer*grip;
  car.yaw+=turnRate*Math.sign(car.speed||1)*dt;
  car.yaw=Math.atan2(Math.sin(car.yaw),Math.cos(car.yaw));
  const oldX=car.position.x,oldZ=car.position.z;
  forward.set(Math.sin(car.yaw),0,-Math.cos(car.yaw));
  car.velocity.copy(forward).multiplyScalar(car.speed);
  car.position.addScaledVector(car.velocity,dt);
  if(handbrake&&Math.abs(car.speed)>2)car.speed*=Math.exp(-1.25*dt);
  if(car.verticalSpeed!==undefined){
    if(car.height>0||car.verticalSpeed>0){car.verticalSpeed-=17*dt;car.height+=car.verticalSpeed*dt;if(car.height<=0){car.height=0;car.verticalSpeed=0;}}
  }
  collideAndDamage(oldX,oldZ);
  car.root.position.set(car.position.x,car.height||0,car.position.z);
  const lean=clamp(-car.steer*car.speed*.009,-.28,.28);
  car.root.rotation.set(clamp(car.verticalSpeed*.018,-.2,.2),car.yaw,lean);
  car.wheelSpin+=car.speed*dt/.39;
  for(const {pivot,front} of car.wheelGroups){pivot.rotation.y=front?car.steer*.42:0;pivot.rotation.x=car.wheelSpin;}
  // Camera modes: a wide chase, closer chase, and low hood camera.
  let desired,look;
  if(cameraMode===2){desired=car.root.position.clone().add(forward.clone().multiplyScalar(-1.15)).add(new THREE.Vector3(0,1.48,0));look=car.root.position.clone().add(forward.clone().multiplyScalar(24)).add(new THREE.Vector3(0,1,0));}
  else {const back=forward.clone().multiplyScalar(-1);const distance=cameraMode===1?9.5:15.5,height=cameraMode===1?4.3:6.2;desired=car.root.position.clone().addScaledVector(back,distance).add(new THREE.Vector3(0,height,0));look=car.root.position.clone().add(forward.clone().multiplyScalar(8)).add(new THREE.Vector3(0,1.15,0));}
  const smoothing=1-Math.exp(-3.7*dt);camera.position.lerp(desired,smoothing);camera.lookAt(look);
  sun.position.set(car.position.x-150,230,car.position.z+95);sun.target.position.set(car.position.x,0,car.position.z);sun.target.updateMatrixWorld();
  for(const cloud of scene.children){if(cloud.userData?.drift){cloud.position.x+=cloud.userData.drift*dt;if(cloud.position.x-cloud.userData.startX>100)cloud.userData.startX=cloud.position.x;}}
  for(let i=particles.length-1;i>=0;i--){const p=particles[i];p.life-=dt;p.mesh.position.addScaledVector(p.velocity,dt);p.velocity.y-=8.5*dt;p.mesh.material.opacity=clamp(p.life/p.maxLife,0,1);p.mesh.scale.multiplyScalar(Math.max(.94,1-dt*.55));if(p.life<=0){scene.remove(p.mesh);p.mesh.geometry.dispose();particles.splice(i,1);}}
  if(toastTimer>0){toastTimer-=dt;if(toastTimer<=0)document.querySelector('#toast').classList.remove('show');}
  updateHUD(car.speed);
  composer.render();
  if(!hasRendered){document.querySelector('#loading').classList.add('done');hasRendered=true;}
}

let hasRendered=false;
function resize(){
  const width=window.innerWidth,height=window.innerHeight;
  camera.aspect=width/height;camera.updateProjectionMatrix();
  renderer.setSize(width,height);composer.setSize(width,height);
}
window.addEventListener('resize', resize);
document.querySelector('#reset-btn').addEventListener('click', resetCar);
document.querySelector('#camera-btn').addEventListener('click', () => { cameraMode = (cameraMode + 1) % 3; });
window.addEventListener('keydown', (e) => { const k = e.key.toLowerCase(); if (['arrowup','arrowdown','arrowleft','arrowright',' '].includes(k)) e.preventDefault(); keys.add(k); if (k === 'r' && !e.repeat) resetCar(); if (k === 'c' && !e.repeat) cameraMode = (cameraMode + 1) % 3; });
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
document.querySelectorAll('.mobile-controls button').forEach(btn => {
  const key = btn.dataset.key;
  const down = (e) => { e.preventDefault(); keys.add(key); btn.classList.add('active'); btn.setPointerCapture?.(e.pointerId); };
  const up = (e) => { e.preventDefault(); keys.delete(key); btn.classList.remove('active'); };
  btn.addEventListener('pointerdown', down); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up);
});

buildCar();
buildPlayground();
buildForest();
buildClouds();
resetCar();
resize();
requestAnimationFrame(frame);
