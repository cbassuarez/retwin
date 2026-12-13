import { useState } from 'react'
import { useSelectionStrip } from '../selectionStrip'
import { t } from '../../i18n'
import { exampleHeight, examplePath } from '../../lib/exampleRoom'
import { say, topic, type Post } from './content'
import { ScanDiagram } from './ScanDiagram'
import type { Line } from './types'

const lime = '#bef21a'
const options: Record<Post, { label: Line | string; hint: Line }[]> = {
  walkthrough: [
    { label:['Floor tape','Bodenklebeband','Ruban au sol','床用テープ','Cinta de piso','Fita de piso','Nastro a pavimento','地面胶带','바닥 테이프'],
      hint:['Mark the tightest turn. Walk it with your hands full and see where you have to turn sideways.',
        'Markieren Sie die engste Kurve. Gehen Sie mit vollen Händen hindurch. Wo müssen Sie sich seitlich drehen?',
        'Marquez le virage le plus serré. Passez les mains chargées. Où devez-vous vous tourner de côté ?',
        '一番狭い曲がり角にテープを貼ります。両手に物を持って歩くと、どこで体を横に向ける必要がありますか？',
        'Marca el giro más estrecho. Pasa con las manos ocupadas. ¿Dónde tienes que ponerte de lado?',
        'Marque a curva mais apertada. Passe com as mãos ocupadas. Onde é preciso virar de lado?',
        'Segna la curva più stretta. Percorrila con le mani occupate e guarda dove devi girarti di lato.',
        '标出最窄的转角。双手拿着东西走一遍，看看在哪里必须侧身。',
        '가장 좁은 모퉁이를 표시하세요. 두 손에 물건을 들고 걸으며 어디서 몸을 옆으로 돌려야 하는지 보세요.'] },
    { label:['Projection','Projektion','Projection','投影','Proyección','Projeção','Proiezione','投影','프로젝션'],
      hint:['For a group review, project both plans in turn. Keep one corner fixed and check a known length each time.',
        'Projizieren Sie beide Pläne nacheinander für die Gruppe. Verwenden Sie dieselbe Ecke und prüfen Sie jedes Mal ein bekanntes Maß.',
        'Pour comparer les plans en groupe, projetez-les à tour de rôle. Gardez le même angle de référence et vérifiez une longueur connue à chaque fois.',
        '複数人で比較するときは、基準の角を固定して図面を順に投影し、毎回、既知の寸法を確かめます。',
        'Para revisar en grupo, proyecta los dos planos por turnos. Mantén fija una esquina y comprueba una longitud conocida cada vez.',
        'Para avaliar em grupo, projete uma planta de cada vez. Mantenha um canto fixo e confira uma medida conhecida a cada troca.',
        'Per una revisione di gruppo, proietta i due schemi a turno. Tieni fisso un angolo e controlla ogni volta una lunghezza nota.',
        '多人一起评审时，轮流投影两个方案。固定一个角，每次都核对一段已知长度。',
        '여럿이 검토할 때는 두 도면을 차례로 투사하세요. 모서리 하나를 고정하고 매번 알고 있는 길이를 확인하세요.'] },
    { label:['Phone AR','AR am Handy','RA mobile','スマホのAR','RA móvil','RA no celular','AR sul telefono','手机 AR','휴대폰 AR'],
      hint:['Place the 3D outline on a supported phone. Mark two corners with tape so you can put the phone down.',
        'Platzieren Sie den 3D-Umriss auf einem kompatiblen Smartphone. Markieren Sie zwei Ecken mit Klebeband und legen Sie das Gerät weg.',
        'Placez le contour 3D avec un téléphone compatible. Marquez deux coins au ruban adhésif pour pouvoir poser le téléphone.',
        '対応スマートフォンで3Dモデルの輪郭を配置し、2つの角にテープを貼ってからスマートフォンを置きます。',
        'Coloca el contorno 3D con un teléfono compatible. Marca dos esquinas con cinta para poder dejar el teléfono.',
        'Posicione o contorno 3D em um celular compatível. Marque dois cantos com fita adesiva para poder deixar o celular de lado.',
        'Posiziona il contorno 3D su un telefono supportato. Segna due angoli con il nastro, così puoi appoggiare il telefono.',
        '在支持的手机上放置 3D 轮廓。用胶带标出两个角，这样就可以放下手机了。',
        '지원되는 휴대폰에서 3D 윤곽을 배치하세요. 모서리 두 개를 테이프로 표시해 두면 휴대폰을 내려놓을 수 있습니다.'] },
  ],
  model: [
    { label:'GLB', hint:['Open one self-contained GLB. Check a known length against the original drawing.',
      'Öffnen Sie eine einzelne GLB-Datei mit allen Daten. Prüfen Sie ein bekanntes Maß anhand der Originalzeichnung.',
      'Ouvrez un GLB qui contient toutes les données. Vérifiez une cote sur le plan d’origine.',
      'データがすべて入ったGLBを1つ開き、元の図面でわかっている長さと照合します。',
      'Abre un GLB con todos los datos incluidos. Comprueba una medida conocida en el plano original.',
      'Abra um GLB com todos os dados incluídos. Confira uma medida conhecida na planta original.',
      'Apri un GLB autonomo. Controlla una lunghezza nota rispetto al disegno originale.',
      '打开一个包含全部数据的 GLB。对照原始图纸核对一段已知长度。',
      '모든 데이터가 담긴 GLB 하나를 여세요. 알고 있는 길이를 원래 도면과 대조하세요.'] },
    { label:'glTF', hint:['Select the .gltf file together with any .bin files and images it references.',
      'Wählen Sie die .gltf-Datei zusammen mit den zugehörigen .bin-Dateien und Bildern aus.',
      'Sélectionnez le fichier .gltf avec les fichiers .bin et les images auxquels il fait référence.',
      '.gltfと、そこから参照する.binファイルや画像を一緒に選択します。',
      'Selecciona el archivo .gltf junto con los archivos .bin y las imágenes a los que hace referencia.',
      'Selecione o arquivo .gltf junto com os arquivos .bin e as imagens que ele usa.',
      'Seleziona il file .gltf insieme ai file .bin e alle immagini a cui fa riferimento.',
      '选择 .gltf 文件，以及它引用的所有 .bin 文件和图片。',
      '.gltf 파일을 그 파일이 참조하는 .bin 파일 및 이미지와 함께 선택하세요.'] },
    { label:'OBJ', hint:['Include any .mtl files and textures. If units are missing, check the export settings first.',
      'Wählen Sie zugehörige .mtl-Dateien und Texturen mit aus. Prüfen Sie bei fehlenden Einheiten zuerst die Exporteinstellungen.',
      'Joignez les fichiers .mtl et les textures associés. Si les unités manquent, vérifiez d’abord les paramètres d’export.',
      '.mtlファイルやテクスチャがあれば一緒に選びます。単位が不明なら、先に書き出し設定を確認します。',
      'Incluye los archivos .mtl y las texturas correspondientes. Si faltan unidades, revisa primero los ajustes de exportación.',
      'Inclua os arquivos .mtl e as texturas correspondentes. Se faltarem unidades, confira primeiro as configurações de exportação.',
      'Includi i file .mtl e le texture. Se mancano le unità, controlla prima le impostazioni di esportazione.',
      '请一并选择 .mtl 文件和纹理。如果缺少单位，请先检查导出设置。',
      '.mtl 파일과 텍스처도 함께 넣으세요. 단위가 없으면 먼저 내보내기 설정을 확인하세요.'] },
    { label:'ZIP', hint:['Use a ZIP with one GLB. If it contains several models, extract the one you want first.',
      'Verwenden Sie ein ZIP-Archiv mit einer GLB-Datei. Bei mehreren Modellen entpacken Sie zuerst das gewünschte.',
      'Utilisez un ZIP avec un seul GLB. S’il contient plusieurs modèles, extrayez d’abord celui qui vous intéresse.',
      'GLBが1つ入ったZIPを使います。モデルが複数入っていれば、必要なものを先に取り出します。',
      'Usa un ZIP con un solo GLB. Si contiene varios modelos, extrae primero el que quieras usar.',
      'Use um ZIP com apenas um GLB. Se houver vários modelos, extraia primeiro o que deseja usar.',
      'Usa uno ZIP con un solo GLB. Se contiene più modelli, estrai prima quello che ti serve.',
      '请使用只含一个 GLB 的 ZIP。如果其中有多个模型，请先解压出你需要的那个。',
      'GLB 하나가 든 ZIP을 사용하세요. 모델이 여러 개 들어 있다면 원하는 것을 먼저 꺼내세요.'] },
  ],
  scan: [
    { label:['Scale','Maßstab','Échelle','縮尺','Escala','Escala','Scala','比例','축척'],
      hint:['The scan is 2% too large in every direction. Check the export units before adjusting scale.',
        'Der Scan ist in jeder Richtung 2 % zu groß. Prüfen Sie vor einer Maßstabsänderung die Exporteinheiten.',
        'Le scan est trop grand de 2 % dans toutes les directions. Vérifiez les unités d’export avant de modifier l’échelle.',
        'スキャンが全方向に2%大きくなっています。縮尺を調整する前に書き出し単位を確認します。',
        'El escaneo es un 2 % mayor en todas las direcciones. Comprueba las unidades de exportación antes de ajustar la escala.',
        'A digitalização está 2% maior em todas as direções. Confira as unidades de exportação antes de ajustar a escala.',
        'La scansione è più grande del 2% in ogni direzione. Controlla le unità di esportazione prima di correggere la scala.',
        '扫描在各个方向上都大了 2%。调整比例之前，请先检查导出单位。',
        '스캔이 모든 방향으로 2% 큽니다. 축척을 조정하기 전에 내보내기 단위를 확인하세요.'] },
    { label:['Distortion','Verzerrung','Déformation','歪み','Distorsión','Distorção','Distorsione','变形','왜곡'],
      hint:['Only the depth stretched. Rescaling would change the wall that already fits. Measure that corner again.',
        'Nur die Tiefe ist verzerrt. Eine Skalierung würde die passende Wand verändern. Messen Sie an der Ecke nach.',
        'Seule la profondeur a augmenté. Changer l’échelle modifierait le mur déjà à la bonne longueur. Remesurez cet angle.',
        '奥行きだけが伸びています。縮尺を変えると、合っている壁の長さも変わります。角をもう一度測ります。',
        'Solo aumentó la profundidad. Ajustar la escala cambiaría la pared que ya coincide. Vuelve a medir esa esquina.',
        'Só a profundidade aumentou. Mudar a escala alteraria a parede que já está certa. Meça esse canto de novo.',
        'Si è allungata solo la profondità. Riscalare cambierebbe la parete che già coincide. Misura di nuovo quell’angolo.',
        '只有进深被拉长了。重新缩放会改变本来吻合的墙。请重新测量那个角。',
        '깊이만 늘어났습니다. 축척을 바꾸면 이미 맞는 벽까지 달라집니다. 그 모서리를 다시 재세요.'] },
    { label:['Position','Position','Position','位置','Posición','Posição','Posizione','位置','위치'],
      hint:['All lengths match, even with the outline 100 mm to the left. Check the starting point and direction.',
        'Alle Längen stimmen, obwohl der Umriss 100 mm zu weit links liegt. Prüfen Sie Startpunkt und Richtung.',
        'Toutes les longueurs concordent malgré un décalage de 100 mm à gauche. Vérifiez le point de départ et la direction.',
        '輪郭が左に100 mmずれていても、長さはすべて合っています。開始点と向きを確認します。',
        'Las longitudes coinciden aunque el contorno esté 100 mm a la izquierda. Comprueba el punto inicial y la dirección.',
        'As medidas coincidem mesmo com o contorno 100 mm à esquerda. Confira o ponto inicial e a direção.',
        'Tutte le lunghezze coincidono, anche con il contorno spostato di 100 mm a sinistra. Controlla il punto di partenza e la direzione.',
        '即使轮廓向左偏了 100 mm，所有长度仍然吻合。请检查起点和方向。',
        '윤곽이 왼쪽으로 100mm 밀려 있어도 길이는 모두 맞습니다. 시작점과 방향을 확인하세요.'] },
  ],
}

// Both drawings follow the actual open-front OBJ from the planner.
function Walk({ mode }: {mode:number}) {
  const outline = examplePath.map(([x,z]) => [230 + x * 69, 44 + z * 69].join(',')).join(' ')
  return <svg viewBox="0 0 460 236" aria-hidden="true" stroke="currentColor" fill="none">
    <path d="M92 36V10M368 36V10M92 20H205M255 20H368M87 26l10-12m266 12 10-12" />
    <text x="230" y="26" textAnchor="middle" stroke="none" fill="currentColor" fontSize="18" className="num">4 m</text>
    <polyline points={outline} fill="#ffffff0a" strokeWidth="2"/>
    {mode === 1 && <g><path d="M230 44L92 210H316L368 144Z" fill="#fff2" strokeDasharray="4 4" />
      <path d="M92 44V144H213V210M92 144H139M213 44V90" stroke={lime} strokeWidth="4" />
    </g>}
    <polyline points={outline} stroke={lime} strokeWidth={mode === 0 ? 7 : 3} />
    <path d="M256 226V126Q256 95 218 95H141m12 -10 -13 10 13 10" strokeDasharray="7 5" strokeWidth="2.4"/>
    <path d="M196 44v36m0 69v60M196 149h62a62 62 0 0 0-62-62" opacity=".8"/>
    {mode === 2 && <g strokeWidth="2.4">
      <rect x="166" y="53" width="126" height="166" rx="16" fill="#0059bde6"/>
      <path d="M209 65h40m-33 143h26" strokeLinecap="round" />
      <path d="M168 170l37-71h48l37 71M168 150h122m-112-22h102m-95-16h87M229 99v94" opacity=".45" strokeWidth="1"/>
      <path d="M184 168l22-59h48l14 31h-16l6 28" stroke={lime} strokeWidth="5"/>
    </g>}
  </svg>
}

function Model({ mode }: {mode:number}) {
  const project = (x:number, z:number, y:number) => [196 + x*52 - z*35, 114 + x*14 + z*31 - y*28].join(',')
  const floor = examplePath.map(([x,z]) => project(x,z,0))
  const top = examplePath.map(([x,z]) => project(x,z,exampleHeight))
  const parts = [['.glb'], ['.gltf','.bin','.png'], ['.obj','.mtl','.jpg'], ['.zip','.glb']][mode]
  return <svg viewBox="0 0 460 236" aria-hidden="true" stroke="currentColor" fill="none">
    <g transform="translate(26 4)">
      <polygon points={floor.join(' ')} fill="#ffffff25" strokeDasharray="4 4"/>
      {floor.slice(1).map((point,i) => <g key={i}>
        <polygon points={[floor[i], point, top[i+1], top[i]].join(' ')} fill={i%2 ? '#ffffff1a' : '#ffffff35'} strokeWidth="1.7"/>
        <path d={'M' + point + ' L' + top[i]} strokeOpacity=".4"/>
      </g>)}
      <polyline points={floor.join(' ')} stroke={lime} strokeWidth="5" strokeLinejoin="round"/>
    </g>
    <path d="M327 113h27m-7-7 7 7-7 7" strokeWidth="1.6" transform="rotate(180 341 113)"/>
    {parts.map((ext,i) => <g key={ext} transform={'translate(370 ' + (113 - parts.length*29 + i*58) + ')'}>
      <path d="M0 0h46l14 14v36H0zM46 0v14h14" strokeWidth="1.6" fill="#0059bd"/>
      <text x="30" y="35" className="num" fontSize="16" stroke="none" fill={i ? 'currentColor' : lime} textAnchor="middle">{ext}</text>
    </g>)}
  </svg>
}

export function Demo({ post, preview = false }: {post:Post; preview?:boolean}) {
  const [mode, choose] = useState(0)
  const strip = useSelectionStrip(mode)
  const drawing = post === 'walkthrough' ? <Walk mode={mode} /> :
    post === 'model' ? <Model mode={mode} /> : <ScanDiagram mode={mode} />
  if (preview) return drawing
  return <figure className="reading-demo">
    {drawing}
    {post === 'scan' && <div className="reading-key"><span>{t('Measured')}</span><span>{t('Scan')}</span></div>}
    <div className="reading-options needs-script" role="group" aria-label={say(topic[post])}>
      {options[post].map(({label}, i) => <button key={i} type="button" aria-pressed={i === mode}
        onClick={() => choose(i)}>{typeof label === 'string' ? label : say(label)}{i === mode && strip}</button>)}
    </div>
    <figcaption aria-live="polite">{say(options[post][mode].hint)}</figcaption>
  </figure>
}

export function TapeEdge() {
  return <div className="reading-edges">
    {['Left','Center','Right'].map((label,i) => <div key={label}>
      <svg viewBox="0 0 100 110" aria-hidden="true">
        <rect width="32" x={18+16*i} y="15" height="90" fill={lime}/>
        <path d="M50 108V6m-8 9 8-9 8 9" fill="none" stroke="currentColor" strokeWidth="2"/>
      </svg>
      {t(label)}
    </div>)}
  </div>
}
