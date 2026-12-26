import { withViteBase } from '@/lib/routerBasename'

/** A generated asset's address, through the base so a PR preview resolves it. */
export const lbAsset = (path: string) => withViteBase(`/littlebite/${path}`)
