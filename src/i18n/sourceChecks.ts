import type { Catalog } from './core'

// German, French, Japanese, Spanish and Brazilian Portuguese.
export default {
  "Inspect floor heights": ["Bodenhöhen prüfen", "Examiner les niveaux du sol", "床の高さを確認", "Revisar alturas del piso", "Verificar alturas do piso"],
  "Height above or below the estimated floor": ["Höhe über oder unter dem geschätzten Bodenniveau", "Hauteur au-dessus ou au-dessous du niveau estimé du sol", "推定した床面からの高低差", "Altura por encima o por debajo del nivel estimado del piso", "Altura acima ou abaixo do nível estimado do piso"],
  "Each square covers {size} per side. Blank areas lack reliable samples.": [
    "Jedes Feld hat eine Seitenlänge von {size}. Für leere Bereiche fehlen verlässliche Messwerte.",
    "Chaque case mesure {size} de côté. Les zones vides manquent de données fiables.",
    "各マスの一辺は {size} です。空白の部分は信頼できる測定値が不足しています。",
    "Cada cuadro mide {size} de lado. Faltan datos fiables en las zonas en blanco.",
    "Cada quadrado mede {size} de lado. Faltam dados confiáveis nas áreas em branco."
  ],
  "Tap a square or use the arrow keys to move the selected point.": [
    "Tippen Sie auf ein Feld oder verschieben Sie den ausgewählten Punkt mit den Pfeiltasten.",
    "Touchez une case ou utilisez les flèches du clavier pour déplacer le point sélectionné.",
    "マスをタップするか、矢印キーで選択した点を移動します。",
    "Toca un cuadro o usa las teclas de flecha para mover el punto seleccionado.",
    "Toque em um quadrado ou use as teclas de seta para mover o ponto selecionado."
  ],
  "Floor point {point}": ["Bodenpunkt {point}", "Point {point} au sol", "床の点 {point}", "Punto {point} del piso", "Ponto {point} do piso"],
  "The scan puts B {distance} higher than A.": ["Im Scan liegt B um {distance} höher als A.", "Sur le scan, B se situe {distance} au-dessus de A.", "スキャンでは B は A より {distance} 高い位置にあります。", "En el escaneo, B está {distance} por encima de A.", "Na digitalização, B fica {distance} acima de A."],
  "The scan puts B {distance} lower than A.": ["Im Scan liegt B um {distance} tiefer als A.", "Sur le scan, B se situe {distance} au-dessous de A.", "スキャンでは B は A より {distance} 低い位置にあります。", "En el escaneo, B está {distance} por debajo de A.", "Na digitalização, B fica {distance} abaixo de A."],
  "The scan puts both points at the same height.": ["Im Scan liegen beide Punkte auf gleicher Höhe.", "Sur le scan, les deux points sont à la même hauteur.", "スキャンでは両方の点が同じ高さにあります。", "En el escaneo, ambos puntos están a la misma altura.", "Na digitalização, os dois pontos estão na mesma altura."],
  "Measure down from one level line to the floor at A and B. Check for a step or an object first.": [
    "Messen Sie bei A und B von derselben waagerechten Linie senkrecht zum Boden. Prüfen Sie zuerst, ob dort eine Stufe oder ein Gegenstand ist.",
    "En A et en B, mesurez la distance verticale entre une même ligne horizontale et le sol. Vérifiez d’abord qu’il n’y a ni marche ni objet.",
    "水平な基準線を 1 本引き、A と B でその線から床までの距離を垂直に測ります。先に段差や物がないか確認してください。",
    "En A y B, mide verticalmente desde la misma línea horizontal hasta el piso. Primero comprueba si hay un escalón o algún objeto.",
    "Em A e B, meça na vertical da mesma linha de nível até o piso. Antes, confira se há algum degrau ou objeto."
  ],
  "Drop to {point}": ["Höhe über {point}", "Hauteur jusqu’à {point}", "基準線から {point} まで", "Altura hasta {point}", "Altura até {point}"],
  "The scan and your readings differ by {distance}. Rescan both areas and the wall base from another direction.": [
    "Der Höhenunterschied weicht um {distance} ab. Scannen Sie beide Bereiche und den unteren Teil der Wand aus einer anderen Richtung erneut.",
    "Le dénivelé mesuré diffère de {distance} de celui du scan. Scannez à nouveau les deux zones et le pied du mur depuis un autre angle.",
    "スキャンと実測の高低差に {distance} のずれがあります。両方のエリアと壁の下端を別の方向から再スキャンしてください。",
    "El desnivel medido difiere en {distance} del escaneo. Vuelve a escanear ambas zonas y la base de la pared desde otra dirección.",
    "O desnível medido difere em {distance} do indicado na digitalização. Digitalize novamente as duas áreas e a base da parede de outro ângulo."
  ],
  "These two areas agree within {limit}. The rest of the floor still needs a check.": [
    "Für diese beiden Bereiche weicht der Scan höchstens {limit} von der Messung ab. Prüfen Sie auch den übrigen Boden.",
    "Pour ces deux zones, l’écart ne dépasse pas {limit}. Il faut encore vérifier le reste du sol.",
    "この 2 か所では実測とのずれが {limit} 以内です。床のほかの部分も確認してください。",
    "En estas dos zonas, la diferencia no supera {limit}. Aún falta comprobar el resto del piso.",
    "Nessas duas áreas, a diferença não passa de {limit}. Ainda falta conferir o restante do piso."
  ],
  "There is too little clear floor here. Rescan the base of the walls from another direction.": [
    "Hier ist zu wenig Boden frei sichtbar. Scannen Sie den unteren Teil der Wände aus einer anderen Richtung erneut.",
    "On voit trop peu de sol dégagé ici. Scannez à nouveau le pied des murs depuis un autre angle.",
    "ここでは床が十分に見えていません。壁の下端を別の方向から再スキャンしてください。",
    "Aquí se ve muy poco piso despejado. Vuelve a escanear la base de las paredes desde otra dirección.",
    "Há pouca área livre do piso visível aqui. Digitalize novamente a base das paredes de outro ângulo."
  ],
  "Keep the two points in different squares.": ["Setzen Sie die beiden Punkte in unterschiedliche Felder.", "Placez les deux points dans des cases différentes.", "2 つの点は別々のマスに置いてください。", "Coloca los dos puntos en cuadros distintos.", "Mantenha os dois pontos em quadrados diferentes."],
  "The selected square has too few floor samples.": ["Für dieses Feld gibt es zu wenige Bodenmesswerte.", "La case sélectionnée contient trop peu de mesures du sol.", "選択したマスは床の測定値が不足しています。", "El cuadro seleccionado tiene muy pocas mediciones del piso.", "Não há medições suficientes do piso no quadrado selecionado."],
  "From {point} to the outline": ["Von {point} zum Umriss", "De {point} au contour", "{point} から輪郭まで", "De {point} al contorno", "De {point} até o contorno"],
  "Clear floor readings": ["Bodenmesswerte löschen", "Effacer les mesures du sol", "床の測定値を消去", "Borrar mediciones del piso", "Limpar medições do piso"],
  "The readings stay here. They do not change the plan or verify placement.": [
    "Die Messwerte bleiben hier. Sie ändern den Plan nicht und bestätigen die Platzierung nicht.",
    "Ces mesures restent ici. Elles ne modifient pas le plan et ne valident pas le positionnement.",
    "測定値はこの画面だけで使われます。プランは変更されず、配置も検証されません。",
    "Las medidas se quedan aquí. No cambian el plano ni verifican la colocación.",
    "As medidas ficam apenas aqui. Não alteram a planta nem verificam o posicionamento."
  ],
  "Using a phone scan? Open {check} to compare three distances with the original room. A diagonal can reveal a stretch that one wall misses.": [
    "Sie verwenden einen Smartphone-Scan? Vergleichen Sie unter {check} drei Strecken mit den Maßen im ursprünglichen Raum. Eine Diagonale kann eine Verzerrung aufdecken, die an einer einzelnen Wand unbemerkt bleibt.",
    "Vous avez scanné la pièce avec un téléphone ? Ouvrez {check} pour comparer trois distances avec celles de la pièce d’origine. Une diagonale peut révéler un étirement invisible sur un seul mur.",
    "スマートフォンでスキャンしましたか？「{check}」で元の部屋の実測値と 3 つの距離を比較できます。壁 1 面ではわからない伸びに、対角線を測ると気づくことがあります。",
    "¿Escaneaste la sala con el teléfono? Abre {check} y compara tres distancias con las de la sala original. Una diagonal puede revelar un estiramiento que no se aprecia al medir una sola pared.",
    "Usou o celular para digitalizar o ambiente? Abra {check} para comparar três distâncias com as do ambiente original. Uma diagonal pode revelar um alongamento que passa despercebido ao medir uma única parede."
  ],
  "Preview only": ["Nur Vorschau", "Aperçu uniquement", "プレビュー専用", "Solo vista previa", "Apenas prévia"],
  "Check scan dimensions": ["Scanmaße prüfen", "Vérifier les dimensions du scan", "スキャンの寸法を確認", "Verificar medidas del escaneo", "Conferir medidas da digitalização"],
  "Measure between the marked corners in the original room, {height} above the floor.": [
    "Messen Sie im ursprünglichen Raum zwischen den markierten Ecken, {height} über dem Boden.",
    "Dans la pièce d’origine, mesurez la distance entre les angles marqués à {height} au-dessus du sol.",
    "元の部屋で、床から {height} の高さで印を付けたコーナー間の距離を測ってください。",
    "En la sala original, mide la distancia entre las esquinas marcadas a {height} del piso.",
    "No ambiente original, meça a distância entre os cantos marcados a {height} do piso."
  ],
  "Scan": ["Scan", "Scan", "スキャン", "Escaneo", "Digitalização"],
  "Measured": ["Gemessen", "Mesuré", "実測", "Medido", "Medido"],
  "Difference": ["Abweichung", "Écart", "差", "Diferencia", "Diferença"],
  "Choose two more corners for a diagonal check.": ["Wählen Sie zwei weitere Ecken, um die Diagonale zu prüfen.", "Choisissez deux autres angles pour vérifier la diagonale.", "対角線を確認するため、さらに 2 つのコーナーを選んでください。", "Elige dos esquinas más para comprobar la diagonal.", "Escolha mais dois cantos para conferir a diagonal."],
  "Measure all three spans to check for distortion.": ["Messen Sie alle drei Strecken, um Verzerrungen zu erkennen.", "Mesurez les trois distances pour détecter une déformation.", "3 区間すべてを測り、ひずみがないか確認してください。", "Mide las tres distancias para detectar distorsiones.", "Meça as três distâncias para detectar distorções."],
  "These spans agree within {limit}. Check the remaining corners and floor separately.": ["Die Abweichung beträgt bei diesen Strecken höchstens {limit}. Prüfen Sie die übrigen Ecken und den Boden separat.", "L’écart sur ces distances ne dépasse pas {limit}. Vérifiez séparément les autres angles et le sol.", "測った区間の差は {limit} 以内です。残りのコーナーと床は別途確認してください。", "La diferencia en estas distancias no supera {limit}. Verifica las demás esquinas y el piso por separado.", "A diferença nessas distâncias não passa de {limit}. Confira os demais cantos e o piso separadamente."],
  "The scan and your measurements disagree. Confirm the corners and units before you tape.": ["Der Scan weicht von Ihren Messungen ab. Prüfen Sie vor dem Abkleben die Ecken und Einheiten.", "Le scan et vos mesures diffèrent. Vérifiez les angles et les unités avant de poser le ruban.", "スキャンと実測値が一致しません。テープを貼る前にコーナーと単位を確認してください。", "El escaneo y tus medidas no coinciden. Confirma las esquinas y las unidades antes de pegar la cinta.", "A digitalização e suas medidas não coincidem. Confira os cantos e as unidades antes de aplicar a fita."],
  "One scale cannot fit all three spans. Check the corners and scan the room again from another direction.": ["Kein einheitlicher Maßstab passt zu allen drei Strecken. Prüfen Sie die Ecken und scannen Sie den Raum aus einer anderen Richtung erneut.", "Aucune échelle unique ne convient aux trois distances. Vérifiez les angles et scannez à nouveau la pièce depuis une autre direction.", "同じ縮尺では 3 区間すべてが一致しません。コーナーを確認し、別の方向から部屋をスキャンし直してください。", "Una sola escala no sirve para las tres distancias. Verifica las esquinas y vuelve a escanear la sala desde otra dirección.", "Uma única escala não serve para as três distâncias. Confira os cantos e digitalize o ambiente de novo a partir de outra direção."],
  "Check the file units. The same scale change could fit all three spans. Verify another length before you resize the file.": ["Prüfen Sie die Einheiten der Datei. Eine einheitliche Maßstabsänderung könnte alle drei Strecken in Einklang bringen. Prüfen Sie eine weitere Länge, bevor Sie das Modell skalieren.", "Vérifiez les unités du fichier. Un même changement d’échelle pourrait convenir aux trois distances. Vérifiez une autre longueur avant de redimensionner le modèle.", "ファイルの単位を確認してください。同じ縮尺変更で 3 区間とも一致する可能性があります。縮尺を変える前に、もう 1 区間の長さを確認してください。", "Verifica las unidades del archivo. Un mismo cambio de escala podría ajustar las tres distancias. Comprueba otra longitud antes de cambiar el tamaño del modelo.", "Confira as unidades do arquivo. Um único ajuste de escala pode servir para as três distâncias. Confira mais um comprimento antes de redimensionar o modelo."],
  "The three measurements cannot form a triangle. Check the numbers and corners.": ["Die drei Messwerte ergeben kein Dreieck. Prüfen Sie die Werte und die Ecken.", "Ces trois mesures ne peuvent pas former un triangle. Vérifiez les valeurs et les angles.", "この 3 つの測定値では三角形ができません。数値とコーナーを確認してください。", "Las tres medidas no forman un triángulo. Verifica los valores y las esquinas.", "As três medidas não formam um triângulo. Confira os valores e os cantos."],
  "Check these distances in the original room. This does not change the plan.": ["Prüfen Sie diese Strecken im ursprünglichen Raum. Der Plan bleibt unverändert.", "Vérifiez ces distances dans la pièce d’origine. Le plan reste inchangé.", "元の部屋でこの距離を確認してください。図面は変更されません。", "Comprueba estas distancias en la sala original. El plano no cambia.", "Confira essas distâncias no ambiente original. A planta permanece igual."],
  "Clear measurements": ["Messwerte löschen", "Effacer les mesures", "測定値を消去", "Borrar medidas", "Limpar medidas"],
  "Enter a positive length in {units}.": ["Geben Sie eine positive Länge in {units} ein.", "Saisissez une longueur positive en {units}.", "{units} 単位で 0 より大きい長さを入力してください。", "Ingresa una longitud positiva en {units}.", "Insira um comprimento positivo em {units}."],
  "Source measurements disagree. Preview only.": ["Die Maße im ursprünglichen Raum weichen ab. Nur Vorschau.", "Les mesures de la pièce d’origine divergent. Aperçu seulement.", "元の部屋の実測値と一致しません。プレビュー専用です。", "Las medidas de la sala original no coinciden. Solo vista previa.", "As medidas do ambiente original não coincidem. Apenas prévia."],
  "Source measurements incomplete. Preview only.": ["Die Messungen im ursprünglichen Raum sind unvollständig. Nur Vorschau.", "Les mesures de la pièce d’origine sont incomplètes. Aperçu seulement.", "元の部屋の測定が完了していません。プレビュー専用です。", "Faltan medidas de la sala original. Solo vista previa.", "Faltam medidas do ambiente original. Apenas prévia."],
  "Largest sampled gap between edges": ["Größter Kantenabstand an den Prüfpunkten", "Écart maximal relevé entre les bords", "サンプル点での端同士の最大距離", "Mayor separación entre bordes en los puntos de muestra", "Maior distância entre bordas nos pontos de amostragem"],
  "At least {length}": ["Mindestens {length}", "Au moins {length}", "{length} 以上", "Al menos {length}", "Pelo menos {length}"],
  "Floor height difference": ["Höhenunterschied der Böden", "Écart de hauteur du sol", "床の高さの差", "Diferencia de altura del piso", "Diferença de altura do piso"],
  "The two scans differ. Check the highlighted edges against the original room.": ["Die beiden Scans weichen voneinander ab. Prüfen Sie die markierten Kanten im ursprünglichen Raum.", "Les deux scans diffèrent. Vérifiez les bords en surbrillance dans la pièce d’origine.", "2 つのスキャンが一致しません。強調表示した端を元の部屋で確認してください。", "Los dos escaneos difieren. Comprueba los bordes resaltados en la sala original.", "As duas digitalizações diferem. Confira as bordas destacadas no ambiente original."],
  "Tap a marked point to replace it, then choose another corner.": ["Tippen Sie auf den zu ersetzenden Punkt und wählen Sie eine andere Ecke.", "Touchez le point marqué à remplacer, puis choisissez un autre angle.", "変更する印付きの点をタップし、別のコーナーを選んでください。", "Toca el punto marcado que quieras sustituir y elige otra esquina.", "Toque no ponto marcado que deseja substituir e escolha outro canto."],
  "Move point {point}": ["Punkt {point} verschieben", "Déplacer le point {point}", "点 {point} を移動", "Mover el punto {point}", "Mover o ponto {point}"],
  "Choose a corner for {point}": ["Ecke für {point} wählen", "Choisir un angle pour {point}", "{point} のコーナーを選択", "Elegir una esquina para {point}", "Escolher um canto para {point}"],
  "Source check": ["Originalmaße prüfen", "Contrôle des mesures d’origine", "元の寸法を確認", "Verificar medidas originales", "Conferir medidas originais"],
  "Scale adjusted from A–B. Preview only.": [
    "Maßstab anhand von A–B angepasst. Nur Vorschau.",
    "Échelle ajustée d’après A–B. Aperçu uniquement.",
    "A–B を基に縮尺を調整しました。プレビュー専用です。",
    "Escala ajustada según A–B. Solo vista previa.",
    "Escala ajustada com base em A–B. Apenas prévia."
  ],
  "Adjust scale using A–B": ["Maßstab an A–B anpassen", "Ajuster l’échelle d’après A–B", "A–B を基に縮尺を調整", "Ajustar escala según A–B", "Ajustar escala com base em A–B"],
  "A–B would scale the whole model by ×{factor}. Retwin checks A–C and B–C separately. The original file stays unchanged.": [
    "Mit A–B würde das gesamte Modell auf das {factor}-Fache skaliert. Retwin prüft A–C und B–C einzeln. Die Originaldatei bleibt unverändert.",
    "Avec A–B, toutes les dimensions du modèle seraient multipliées par {factor}. Retwin vérifie A–C et B–C séparément. Le fichier d’origine reste intact.",
    "A–B を基にすると、モデル全体の寸法が {factor} 倍になります。Retwin は A–C と B–C を個別に確認します。元のファイルは変わりません。",
    "Con A–B, todas las dimensiones del modelo se multiplicarían por {factor}. Retwin comprueba A–C y B–C por separado. El archivo original no cambia.",
    "Com A–B, todas as dimensões do modelo seriam multiplicadas por {factor}. O Retwin confere A–C e B–C separadamente. O arquivo original não muda."
  ],
  "Restore file scale": ["Dateimaßstab wiederherstellen", "Rétablir l’échelle du fichier", "ファイルの縮尺に戻す", "Restaurar la escala del archivo", "Restaurar escala do arquivo"],
  "The outline or corners changed at this height. Keep the original scale and check the room again.": [
    "Auf dieser Höhe haben sich der Umriss oder die Ecken geändert. Behalten Sie den ursprünglichen Maßstab bei und prüfen Sie den Raum erneut.",
    "À cette hauteur, le contour ou les angles ont changé. Gardez l’échelle d’origine et vérifiez à nouveau la pièce.",
    "この高さでは輪郭またはコーナーが変わりました。元の縮尺のまま、部屋をもう一度確認してください。",
    "A esta altura cambió el contorno o la posición de las esquinas. Mantén la escala original y vuelve a comprobar la sala.",
    "Nesta altura, o contorno ou a posição dos cantos mudou. Mantenha a escala original e confira o ambiente de novo."
  ],
  "Check another length and the floor before taping.": [
    "Prüfen Sie vor dem Abkleben eine weitere Länge und den Boden.",
    "Vérifiez une autre longueur et le sol avant de poser le ruban adhésif.",
    "テープを貼る前に、別の区間の長さと床を確認してください。",
    "Comprueba otra longitud y el piso antes de pegar la cinta adhesiva.",
    "Confira outra medida e o piso antes de aplicar a fita adesiva."
  ],
  "File": ["Datei", "Fichier", "ファイル", "Archivo", "Arquivo"],
  "Adjusted": ["Angepasst", "Ajusté", "調整後", "Ajustado", "Ajustado"],
  "Aligning again will remove the A–B scale correction and the current outline. Continue?": [
    "Beim erneuten Ausrichten werden die Maßstabskorrektur anhand von A–B und der aktuelle Umriss entfernt. Fortfahren?",
    "Un nouvel alignement supprimera la correction d’échelle basée sur A–B et le contour actuel. Continuer ?",
    "位置を合わせ直すと、A–B による縮尺補正と現在の輪郭が消えます。続けますか？",
    "Si vuelves a alinear el modelo, se perderán el ajuste de escala según A–B y el contorno actual. ¿Continuar?",
    "Alinhar de novo removerá o ajuste de escala feito com A–B e o contorno atual. Continuar?"
  ],
  "Restore file scale before changing the section.": [
    "Stellen Sie vor dem Ändern des Schnitts den Maßstab der Datei wieder her.",
    "Rétablissez l’échelle du fichier avant de modifier la coupe.",
    "断面を変更する前に、ファイルの縮尺に戻してください。",
    "Restaura la escala del archivo antes de cambiar la sección.",
    "Restaure a escala do arquivo antes de alterar a seção."
  ],
  "Check the units and measure A–B again. A correction needs all three distances to agree and cannot exceed 5%.": [
    "Prüfen Sie die Einheiten und messen Sie A–B erneut. Die Korrektur muss zu allen drei Strecken passen und darf höchstens 5 % betragen.",
    "Vérifiez les unités et mesurez à nouveau A–B. La correction doit convenir aux trois distances et ne peut pas dépasser 5 %.",
    "単位を確認し、A–B を測り直してください。補正できるのは 3 区間すべてで距離が合う場合のみで、補正の上限は 5% です。",
    "Verifica las unidades y vuelve a medir A–B. El ajuste debe servir para las tres distancias y no puede superar el 5 %.",
    "Confira as unidades e meça A–B de novo. O ajuste precisa servir para as três distâncias e não pode passar de 5%."
  ],
} satisfies Catalog
