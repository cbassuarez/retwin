import type { Catalog } from './core'

// The model step before tape, and the model sheet in the camera.
// Order: de, fr, ja, es, pt-BR, it, zh-Hans, ko.
const models: Catalog = {
  'Choose your model.': ['Wählen Sie Ihr Modell.', 'Choisissez votre modèle.', 'モデルを選びます。', 'Elige tu modelo.', 'Escolha seu modelo.', 'Scegli il modello.', '选择你的模型。', '모델을 선택하세요.'],
  'Models': ['Modelle', 'Modèles', 'モデル', 'Modelos', 'Modelos', 'Modelli', '模型', '모델'],
  'Upload a 3D file': ['3D-Datei hochladen', 'Importer un fichier 3D', '3D ファイルをアップロード', 'Subir un archivo 3D', 'Enviar um arquivo 3D', 'Carica un file 3D', '上传 3D 文件', '3D 파일 업로드'],
  'Choose a file': ['Datei wählen', 'Choisir un fichier', 'ファイルを選ぶ', 'Elegir un archivo', 'Escolher um arquivo', 'Scegli un file', '选择文件', '파일 선택'],
  'Change model': ['Modell wechseln', 'Changer de modèle', 'モデルを変更', 'Cambiar modelo', 'Trocar modelo', 'Cambia modello', '更换模型', '모델 변경'],
  'A new model clears this placement.': ['Ein neues Modell löscht diese Platzierung.', 'Un nouveau modèle efface ce placement.', '新しいモデルにすると、この配置は消えます。', 'Un modelo nuevo borra esta colocación.', 'Um novo modelo apaga este posicionamento.', 'Un nuovo modello cancella questo posizionamento.', '更换模型会清除当前的放置。', '새 모델을 선택하면 이 배치가 지워집니다.'],
}

export default models
