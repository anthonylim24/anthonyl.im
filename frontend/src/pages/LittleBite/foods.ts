import type { FurKind } from './nib/coat'
import manifest from './foods.manifest.json'
import { lbAsset } from './assets'

export type FoodId = keyof typeof manifest

export interface Food {
  id: FoodId
  name: string
  kcal: number
  /** The color it lends the fur, which is the food at its best rather than its average. */
  coat: string
  fur: FurKind
  plant: boolean
  width: number
  height: number
  crumbs: readonly string[]
  picture: string
  relief: string
}

type Facts = [name: string, kcal: number, coat: string, fur: FurKind, plant?: boolean]

/* Calories for one ordinary serving, from the USDA tables the app also uses, rounded. */
const FACTS: Record<FoodId, Facts> = {
  avocado: ['Avocado', 160, '#9CB24E', 'plant', true],
  bacon: ['Bacon', 278, '#B4503C', 'silk'],
  'beef-noodle-soup': ['Noodle soup', 423, '#8A5A33', 'sleek'],
  beets: ['Beets', 35, '#A8315C', 'plant', true],
  blueberries: ['Blueberries', 43, '#5B73BE', 'plant', true],
  broccoli: ['Broccoli', 31, '#5C9444', 'plant', true],
  'chicken-curry': ['Chicken curry', 118, '#D9692B', 'silk'],
  croissant: ['Croissant', 457, '#DE9440', 'fluff'],
  cupcake: ['Cupcake', 275, '#F2A0B4', 'curl'],
  donut: ['Donut', 270, '#F082AC', 'curl'],
  'fried-egg': ['Fried egg', 90, '#F7B733', 'silk'],
  latte: ['Latte', 60, '#B98556', 'sleek'],
  matcha: ['Matcha latte', 120, '#A3B45A', 'sleek'],
  orange: ['Orange', 62, '#F79A25', 'plant', true],
  pancake: ['Pancake', 243, '#E3A24C', 'fluff'],
  rice: ['Rice', 410, '#EFE6D2', 'fluff'],
  salmon: ['Salmon', 350, '#F28A5F', 'silk'],
  'scrambled-eggs': ['Scrambled eggs', 105, '#F5C84A', 'silk'],
  strawberry: ['Strawberry', 32, '#E5484A', 'plant', true],
  taco: ['Taco', 210, '#D9A04A', 'fluff'],
  watermelon: ['Watermelon', 86, '#EE5F63', 'plant', true],
}

const dish = (id: FoodId): Food => {
  const [name, kcal, coat, fur, plant = false] = FACTS[id]
  const { width, height, crumbs } = manifest[id]
  return { id, name, kcal, coat, fur, plant, width, height, crumbs, picture: lbAsset(`minis/${id}.webp`), relief: lbAsset(`minis/${id}-relief.webp`) }
}

export const FOODS = Object.keys(FACTS).reduce(
  (all, id) => ({ ...all, [id]: dish(id as FoodId) }),
  {} as Record<FoodId, Food>,
)
