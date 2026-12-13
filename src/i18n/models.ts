import type { Catalog } from './core'

// The model step before tape, and the model sheet in the camera.
// Order: de, fr, ja, es, pt-BR.
const models: Catalog = {
  'Choose your model.': ['Wählen Sie Ihr Modell.', 'Choisissez votre modèle.', 'モデルを選びます。', 'Elige tu modelo.', 'Escolha seu modelo.'],
  'Models': ['Modelle', 'Modèles', 'モデル', 'Modelos', 'Modelos'],
  'Upload a 3D file': ['3D-Datei hochladen', 'Importer un fichier 3D', '3D ファイルをアップロード', 'Subir un archivo 3D', 'Enviar um arquivo 3D'],
  'Choose a file': ['Datei wählen', 'Choisir un fichier', 'ファイルを選ぶ', 'Elegir un archivo', 'Escolher um arquivo'],
  'Change model': ['Modell wechseln', 'Changer de modèle', 'モデルを変更', 'Cambiar modelo', 'Trocar modelo'],
  'A new model clears this placement.': ['Ein neues Modell löscht diese Platzierung.', 'Un nouveau modèle efface ce placement.', '新しいモデルにすると、この配置は消えます。', 'Un modelo nuevo borra esta colocación.', 'Um novo modelo apaga este posicionamento.'],
}

export default models
