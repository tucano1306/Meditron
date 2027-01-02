// El diccionario de inglés de la app, por partes. Cada parte trae:
//   exact:    el texto tal cual aparece → su inglés
//   patterns: con huecos {0}, {1}… en el orden del español → su inglés
// Los textos nuevos de la app se encuentran con: node scripts/i18n-check.mjs
import type { Dictionary } from '../translate'
import * as api from './api'
import * as screens from './screens'
import * as payment from './payment'
import * as payroll from './payroll'
import * as fuel from './fuel'
import * as fare from './fare'
import * as dispatch from './dispatch'
import * as team from './team'
import * as guide from './guide'
import * as hourly from './hourly'
import * as ui from './ui'
import * as lib from './lib'
import * as common from './common'
import * as rating from './rating'
import * as mail from './mail'

const parts = [api, screens, payment, payroll, fuel, fare, dispatch, team, guide, hourly, ui, lib, common, rating, mail]

export const english: Dictionary = {
  exact: Object.assign({}, ...parts.map(part => part.exact)),
  patterns: Object.assign({}, ...parts.map(part => part.patterns)),
}
