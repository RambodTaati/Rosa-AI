/**
 * Local type declarations for react-syntax-highlighter (the package ships
 * no TypeScript types and @types/react-syntax-highlighter is not installed).
 */

declare module 'react-syntax-highlighter' {
  import type { ComponentType, CSSProperties, ReactNode } from 'react'

  export interface SyntaxHighlighterProps {
    language?: string
    style?: CSSProperties | ((node: { properties?: Record<string, unknown> }) => CSSProperties)
    customStyle?: CSSProperties
    codeTagProps?: Record<string, unknown>
    useInlineStyles?: boolean
    showLineNumbers?: boolean
    wrappingComponent?: ComponentType<Record<string, unknown>>
    children?: ReactNode
    [key: string]: unknown
  }

  export const Prism: ComponentType<SyntaxHighlighterProps>
  export const Light: ComponentType<SyntaxHighlighterProps>
  export const Dark: ComponentType<SyntaxHighlighterProps>
}

declare module 'react-syntax-highlighter/dist/esm/styles/prism' {
  import type { CSSProperties } from 'react'
  export const oneDark: CSSProperties
  export const oneLight: CSSProperties
  export const vs2015: CSSProperties
  export const nord: CSSProperties
}