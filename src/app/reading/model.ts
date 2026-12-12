import type { Reading } from './types'

export default {
  title: [
    'How to view a 3D model at full scale in your room',
    'Ein 3D-Modell in Originalgröße im eigenen Raum ansehen',
    'Comment voir un modèle 3D à taille réelle dans votre pièce',
    '部屋に 3D モデルを実寸で表示する方法',
    'Cómo ver un modelo 3D a escala real en tu habitación',
    'Como ver um modelo 3D em tamanho real no seu ambiente',
  ],
  description: [
    'View a GLB, glTF or OBJ in your room. Check the scale, place it with AR on a supported phone or mark the outline on the floor by hand.',
    'GLB, glTF oder OBJ im Raum ansehen, den Maßstab prüfen und den Umriss per AR auf einem geeigneten Smartphone oder von Hand auf den Boden übertragen.',
    'Visualisez un GLB, glTF ou OBJ dans votre pièce. Vérifiez son échelle et tracez le contour au sol en réalité augmentée ou à la main.',
    'GLB、glTF、OBJ を部屋に実寸で表示する方法です。縮尺を確かめ、対応スマートフォンの AR または手作業で床に輪郭を描きます。',
    'Visualiza un GLB, glTF u OBJ en tu habitación. Verifica la escala y marca el contorno en el piso con realidad aumentada o a mano.',
    'Veja um GLB, glTF ou OBJ no ambiente. Confira a escala e marque o contorno no piso com realidade aumentada ou à mão.',
  ],
  intro: [
    'To see a single object in your room, open it in an AR viewer and aim at the floor. To walk the outline with retwin, use a 3D file that includes the floor and walls. Check a known dimension before placing it.',
    'Um ein einzelnes Objekt im Raum zu sehen, öffnen Sie es in einer AR-App und richten Sie die Kamera auf den Boden. Für einen begehbaren Umriss in retwin verwenden Sie eine 3D-Datei mit Boden und Wänden. Prüfen Sie vor dem Platzieren ein bekanntes Maß.',
    'Pour voir un objet seul dans la pièce, ouvrez-le dans une application de réalité augmentée et visez le sol. Pour parcourir le tracé avec retwin, utilisez un fichier 3D qui inclut le sol et les murs. Vérifiez une cote connue avant de le placer.',
    '単体の物を部屋に置いて見るには、ARビューアで開き、カメラを床に向けます。retwinで輪郭に沿って歩くには、床と壁を含む3Dファイルを使います。配置する前に既知の寸法を確認してください。',
    'Para ver un solo objeto en tu habitación, ábrelo en un visor de realidad aumentada y apunta al piso. Para recorrer el contorno con retwin, usa un archivo 3D que incluya el piso y las paredes. Verifica una medida conocida antes de colocarlo.',
    'Para ver um objeto no ambiente, abra-o em um visualizador de realidade aumentada e aponte a câmera para o piso. Para percorrer o contorno com o retwin, use um arquivo 3D com piso e paredes. Confira uma medida conhecida antes de posicionar o modelo.',
  ],
  sections: [
    {
      id: 'viewer',
      title: [
        'Do you need a view or an outline?', 'Ansicht oder Bodenmarkierung?', 'Une vue ou un tracé au sol ?',
        '画面で見るか、床に印を付けるか', '¿Quieres verlo o marcar el contorno?', 'Você quer visualizar ou marcar o contorno?',
      ],
      paragraphs: [
        [
          'An AR viewer can show you the view from the doorway. To walk around the model hands-free, mark its outline on the floor.',
          'Für den Blick von der Tür aus reicht oft eine einfache AR-Ansicht. Wenn Sie mit beiden Händen frei um das Modell herumgehen möchten, markieren Sie den Umriss auf dem Boden.',
          'Pour voir le modèle depuis la porte, une simple vue en RA peut suffire. Pour en faire le tour les mains libres, tracez son contour au sol.',
          '入口から見た印象を確かめるだけなら、シンプルな AR ビューアで十分な場合があります。両手を空けて周囲を歩きたいときは、床に輪郭を残しましょう。',
          'Para ver el modelo desde la puerta puede bastar un visor de RA. Si quieres caminar a su alrededor con las manos libres, marca el contorno en el piso.',
          'Para ver o modelo da porta, um visualizador de RA pode bastar. Se quiser circular ao redor dele com as mãos livres, marque o contorno no piso.',
        ],
        [
          'Retwin traces edges relative to the floor in your file. Check the outline from above. If the top overhangs a narrow base, which edge limits your space?',
          'Retwin sucht in der 3D-Datei nach dem Boden und nach Kanten für den Umriss. Prüfen Sie den Vorschlag von oben. Ein schmaler Sockel kann einen breiteren Überstand haben. Entscheiden Sie, welche Kante für den Platzbedarf maßgeblich ist.',
          'Retwin repère dans votre fichier 3D le sol et les bords à tracer. Examinez le contour proposé en vue de dessus. Un élément peut dépasser largement de sa base. Choisissez la limite qui détermine l’espace nécessaire.',
          'retwin は 3D ファイルから床と輪郭に使える縁を探します。提案された輪郭を上から確認してください。底部が細くても上部が大きく張り出すことがあります。必要な空間を決めるのがどの縁かを見極めます。',
          'Retwin busca el piso y los bordes que puede trazar en tu archivo 3D. Revisa el contorno propuesto desde arriba. La parte superior puede sobresalir de una base estrecha. Decide qué borde determina el espacio que necesitas.',
          'O retwin procura o piso e as bordas que consegue traçar no arquivo 3D. Confira o contorno proposto visto de cima. A parte superior pode ultrapassar uma base estreita. Decida qual borda define o espaço necessário.',
        ],
      ],
    },
    {
      id: 'export',
      title: [
        'Choose a file your phone can open', 'Eine passende Datei für das Smartphone wählen', 'Choisir un fichier adapté au téléphone',
        'スマートフォンで開けるファイルを選ぶ', 'Elige un archivo que puedas abrir en el teléfono', 'Escolha um arquivo que abra no celular',
      ],
      paragraphs: [
        [
          'Export a self-contained GLB in meters with the Y axis up. In retwin on your phone, choose [[Open scan]]. A ZIP containing one GLB also works.',
          'Wenn Sie die Exporteinstellungen wählen können, speichern Sie alles in einer GLB-Datei in Metern mit der Y-Achse nach oben. Übertragen Sie diese Datei auf Ihr Smartphone. Wählen Sie in retwin [[Open scan]]. Ein ZIP-Archiv mit einer einzelnen GLB-Datei funktioniert ebenfalls.',
          'Si vous maîtrisez l’export, regroupez tout dans un seul GLB en mètres, avec l’axe Y vers le haut. Transférez ce fichier sur le téléphone. Dans retwin, choisissez [[Open scan]]. Une archive ZIP contenant un seul GLB convient aussi.',
          '書き出し設定を選べる場合は、メートル単位で Y 軸を上にし、必要なデータを一つの GLB にまとめます。そのファイルをスマートフォンに送り、retwin で「[[Open scan]]」を選びます。GLB が 1 個入った ZIP も使えます。',
          'Si puedes elegir cómo exportar, guarda todo en un solo GLB en metros con el eje Y hacia arriba. Transfiere ese archivo al teléfono. En retwin, elige [[Open scan]]. También sirve un ZIP con un solo GLB.',
          'Se puder configurar a exportação, salve tudo em um único GLB em metros com o eixo Y para cima. Transfira esse arquivo para o celular. No retwin, escolha [[Open scan]]. Um ZIP com um único GLB também funciona.',
        ],
        [
          'Missing files? Select the model and its companion files together. Look for .bin files and images with glTF, or .mtl files and textures with OBJ.',
          'Wenn eine glTF-Datei nicht lädt, suchen Sie die zugehörige .bin-Datei und die Bilder. Prüfen Sie bei OBJ, ob eine .mtl-Datei und Texturen dazugehören. Wählen Sie das Modell und die zugehörigen Dateien gemeinsam aus.',
          'Si le fichier glTF ne se charge pas, cherchez le fichier .bin et les images associés. Pour un OBJ, vérifiez la présence du fichier .mtl et des textures. Sélectionnez le modèle et ses fichiers associés en même temps.',
          'glTF が読み込めない場合は、対応する .bin ファイルと画像を探します。OBJ では .mtl ファイルとテクスチャを確認します。モデルと関連ファイルをまとめて選んでください。',
          'Si no se carga el glTF, busca el archivo .bin y las imágenes asociadas. Para un OBJ, busca el archivo .mtl y las texturas. Selecciona el modelo y sus archivos asociados a la vez.',
          'Se o glTF não carregar, procure o arquivo .bin e as imagens correspondentes. Para um OBJ, confira se há um arquivo .mtl e texturas. Selecione o modelo e os arquivos associados de uma só vez.',
        ],
      ],
    },
    {
      id: 'scale',
      title: [
        'Test the size before you place it', 'Die Größe vor dem Platzieren prüfen', 'Vérifier la taille avant le placement',
        '配置する前に大きさを確かめる', 'Comprueba el tamaño antes de colocar el modelo', 'Confira o tamanho antes de posicionar o modelo',
      ],
      paragraphs: [
        [
          'A span marked 1200 mm on the drawing measures 1.2 m in a correctly scaled model. If it reads 1200 m, check the export units. Moving the model cannot fix its scale.',
          'Ein Abstand von 1200 mm auf der Zeichnung muss im exportierten Modell 1,2 m betragen. Steht dort 1200 m, prüfen Sie die Exporteinheiten. Verschieben ändert den Maßstab nicht.',
          'Un écart de 1200 mm sur le dessin doit mesurer 1,2 m dans le modèle exporté. Si vous lisez 1200 m, vérifiez les unités d’exportation. Déplacer le modèle ne corrige pas son échelle.',
          '例えば図面上で二つの角の間が 1200 mm なら、メートル単位で書き出したモデルでは 1.2 m になります。1200 m と表示されたら、書き出しの単位を確認します。モデルを近づけたり遠ざけたりしても縮尺は直りません。',
          'Supón que el dibujo indica 1200 mm entre dos esquinas. En un modelo exportado en metros, esa distancia debe ser de 1,2 m. Si indica 1200 m, comprueba las unidades de exportación. Acercar o alejar el modelo no corrige la escala.',
          'Suponha que o desenho indique 1200 mm entre dois cantos. Em um modelo exportado em metros, a mesma distância deve ser de 1,2 m. Se aparecerem 1200 m, confira as unidades de exportação. Aproximar ou afastar o modelo não corrige a escala.',
        ],
        [
          'For a unitless OBJ, verify the export settings before confirming meters. For a room scan, use [[Check scan dimensions]] when available. Measure all three spans. One wall can match while another stretches.',
          'Bestätigen Sie bei einem OBJ ohne Einheit Meter nur, wenn Sie die Exporteinstellung kennen. Nutzen Sie bei einem Raumscan nach Möglichkeit [[Check scan dimensions]]. Messen Sie die drei Strecken im ursprünglichen Raum. Trotz passender Wandlänge kann der Scan in einer anderen Richtung gestreckt sein.',
          'Pour un OBJ sans unité, ne confirmez les mètres que si vous connaissez le réglage d’exportation. Pour un scan de pièce, utilisez [[Check scan dimensions]] si cette option apparaît. Mesurez les trois distances dans la pièce d’origine. Un mur de la bonne longueur peut masquer un étirement dans une autre direction.',
          '単位情報のない OBJ では、メートルで書き出したと分かっている場合だけ承認します。部屋のスキャンで「[[Check scan dimensions]]」が表示されたら、元の部屋で 3 区間を測りましょう。一つの壁の長さが合っていても、別の方向に伸びていることがあります。',
          'Si el OBJ no indica unidades, confirma los metros solo si conoces la configuración de exportación. Para un escaneo de una habitación, usa [[Check scan dimensions]] si aparece. Mide los tres tramos en la habitación original. Una pared puede medir lo correcto y el escaneo estar estirado en otra dirección.',
          'Para um OBJ sem unidade, confirme metros apenas se souber como ele foi exportado. Ao escanear um ambiente, use [[Check scan dimensions]] se a opção aparecer. Meça os três trechos no ambiente original. Mesmo que uma parede tenha o comprimento certo, o modelo pode estar esticado em outra direção.',
        ],
      ],
    },
    {
      id: 'floor',
      title: [
        'Take the outline off the screen', 'Den Umriss auf den Boden übertragen', 'Passer de l’écran au sol',
        '画面の輪郭を床に写す', 'Pasa el contorno de la pantalla al piso', 'Leve o contorno da tela para o piso',
      ],
      paragraphs: [
        [
          'Choose [[Open camera]] if available. Scan a clear, level floor. Drag the model to move it. Turn with two fingers. It snaps to the grid or a detected wall. Check the far end before choosing [[Lock position]].',
          'Wählen Sie [[Open camera]], falls verfügbar. Scannen Sie eine freie, ebene Bodenfläche, bis das Raster erscheint. Ziehen Sie das Modell und drehen Sie es mit zwei Fingern. Es rastet am Raster oder an einer erkannten Wand ein. Prüfen Sie das entfernte Ende, bevor Sie [[Lock position]] wählen.',
          'Choisissez [[Open camera]] si cette option apparaît. Scannez un sol horizontal et dégagé jusqu’à voir la grille. Faites glisser le modèle et tournez-le avec deux doigts. Il s’aligne sur la grille ou sur un mur détecté. Vérifiez l’extrémité opposée avant de choisir [[Lock position]].',
          '「[[Open camera]]」が表示されたら選び、グリッドが出るまで物のない水平な床を映します。モデルをドラッグし、2 本の指で回転すると、グリッドまたは検出した壁に吸着します。奥の端を確認してから「[[Lock position]]」を選びます。',
          'Elige [[Open camera]] si aparece. Escanea un piso nivelado y despejado hasta ver la cuadrícula. Arrastra el modelo y gíralo con dos dedos. Se ajusta a la cuadrícula o a una pared detectada. Comprueba el extremo más alejado antes de elegir [[Lock position]].',
          'Escolha [[Open camera]] se a opção aparecer. Escaneie um piso nivelado e livre até ver a grade. Arraste o modelo e gire-o com dois dedos. Ele se alinha à grade ou a uma parede detectada. Confira a extremidade mais distante antes de escolher [[Lock position]].',
        ],
        [
          'No camera option? In the workspace, choose [[Settings]] → [[Advanced]] → [[Placement tools]], then [[Advanced · Measure by hand]]. Mark A and B as shown. Measure each corner from those fixed points. Use [[Quick Look preview]] for visual review only.',
          'Keine Kameraoption? Öffnen Sie im Arbeitsbereich [[Settings]] → [[Advanced]] → [[Placement tools]] und wählen Sie [[Advanced · Measure by hand]]. Markieren Sie A und B im angezeigten Abstand. Bestimmen Sie mit diesen festen Punkten jede Ecke. Nutzen Sie [[Quick Look preview]] nur zur Ansicht, falls verfügbar.',
          'Pas d’option caméra ? Dans l’espace de travail, ouvrez [[Settings]] → [[Advanced]] → [[Placement tools]] et choisissez [[Advanced · Measure by hand]]. Marquez A et B à la distance indiquée. Utilisez ces points fixes pour situer chaque angle. Si vous voyez [[Quick Look preview]], utilisez-le uniquement pour un aperçu visuel.',
          'カメラの選択肢がなければ、作業画面で「[[Settings]] → [[Advanced]] → [[Placement tools]]」を開き、「[[Advanced · Measure by hand]]」を選びます。表示された間隔で A と B に印を付け、この 2 点を固定して各角の位置を求めます。「[[Quick Look preview]]」は見た目の確認専用です。',
          '¿No aparece la opción de cámara? En el espacio de trabajo, abre [[Settings]] → [[Advanced]] → [[Placement tools]] y elige [[Advanced · Measure by hand]]. Marca A y B con la separación indicada. Usa esos puntos fijos para localizar cada esquina. Si aparece [[Quick Look preview]], úsalo solo como vista previa.',
          'Sem opção de câmera? Na área de trabalho, abra [[Settings]] → [[Advanced]] → [[Placement tools]] e escolha [[Advanced · Measure by hand]]. Marque A e B com a distância indicada. Use esses pontos fixos para localizar cada canto. Se aparecer [[Quick Look preview]], use apenas para ver o modelo.',
        ],
        [
          'Mark both ends of a long edge with masking tape. Check the distance between marks and from each mark to a fixed wall. If either check fails, stop and review scale and position.',
          'Kleben Sie an beide Enden einer langen Kante je einen kurzen Streifen Malerkrepp. Messen Sie den Abstand zwischen den Markierungen und ihre Abstände zu einer festen Wand. Stoppen Sie bei Abweichungen und prüfen Sie Maßstab und Position erneut.',
          'Posez un petit morceau de ruban adhésif de masquage à chaque extrémité d’un bord long. Mesurez la distance entre les marques puis leur distance à un mur fixe. En cas d’écart, arrêtez-vous et revérifiez l’échelle et la position.',
          '長い辺の両端にマスキングテープを短く貼ります。印の間隔と、それぞれの印から固定された壁までの距離を測ります。どちらかが合わなければ中止し、縮尺と位置を再確認してください。',
          'Pega una tira corta de cinta adhesiva de pintor en cada extremo de un borde largo. Mide la distancia entre las marcas y de cada marca a una pared fija. Si algo no coincide, detente y revisa la escala y la posición.',
          'Cole uma tira curta de fita crepe em cada ponta de uma borda longa. Meça a distância entre as marcas e de cada marca até uma parede fixa. Se alguma medida não coincidir, pare e reveja a escala e a posição.',
        ],
      ],
    },
  ],
  takeaway: [
    'Put the phone down and walk the route. At the tightest spot, check the space at the height of the widest part of the model.',
    'Legen Sie das Smartphone weg und gehen Sie den geplanten Weg ab. Prüfen Sie an der engsten Stelle zur Wand den Platz auf Höhe des breitesten Teils des Modells.',
    'Posez le téléphone et parcourez le trajet prévu. Là où le ruban passe le plus près du mur, vérifiez l’espace à la hauteur de la partie la plus large du modèle.',
    'スマートフォンを置き、実際に通る経路を歩いてみましょう。テープが壁に最も近い場所で、モデルの幅が最も広くなる高さの空きも確認します。',
    'Deja el teléfono y recorre el trayecto que te interesa. Donde la cinta quede más cerca de la pared, comprueba el espacio a la altura de la parte más ancha del modelo.',
    'Deixe o celular de lado e percorra o caminho que você pretende usar. Onde a fita ficar mais perto da parede, confira o espaço na altura da parte mais larga do modelo.',
  ],
} satisfies Reading
