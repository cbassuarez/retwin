import type { Catalog } from './core'

// German, French, Japanese, Spanish and Brazilian Portuguese.
export default {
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
