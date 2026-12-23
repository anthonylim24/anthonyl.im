/** The WGSL modules, put together per character. */
import type { CharacterId } from '../body/shapes'
import frame from './frame.wgsl?raw'
import jelly from './jelly.wgsl?raw'
import mini from './mini.wgsl?raw'
import photons from './photons.wgsl?raw'
import picture from './picture.wgsl?raw'
import post from './post.wgsl?raw'
import things from './things.wgsl?raw'
import cub from './worlds/cub.wgsl?raw'
import flan from './worlds/flan.wgsl?raw'
import mochi from './worlds/mochi.wgsl?raw'
import moon from './worlds/moon.wgsl?raw'
import soda from './worlds/soda.wgsl?raw'

export const WORLDS: Record<CharacterId, string> = { mochi, soda, flan, cub, moon }
const join = (...parts: string[]) => parts.join('\n')

export const postCode = join(frame, post)
export const thingsCode = join(frame, things)
export const pictureCode = (id: CharacterId) => join(frame, jelly, WORLDS[id], picture)
export const photonCode = (id: CharacterId) => join(frame, jelly, WORLDS[id], photons)
export const miniCode = (id: CharacterId) => join(frame, jelly, WORLDS[id], mini)
