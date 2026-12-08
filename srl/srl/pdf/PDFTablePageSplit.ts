export type TablePageSplitConfig = {
  titleSpacerSourceSelector?: string
}

type TableSplitWindow = Window & {
  __srlTablePageSplit?: 'reserved' | 'running'
}

export function reserveTablePageSplit(): void {
  const pdfWindow = window as TableSplitWindow
  pdfWindow.__srlTablePageSplit ??= 'reserved'
}

export function initializeDefaultTablePageSplit(): void {
  if (!(window as TableSplitWindow).__srlTablePageSplit) {
    initializeTablePageSplit()
  }
}

export function initializeTablePageSplit(config: TablePageSplitConfig = {}): void {
  const pdfWindow = window as TableSplitWindow
  if (pdfWindow.__srlTablePageSplit === 'running') return
  pdfWindow.__srlTablePageSplit = 'running'

  const LEFT_PAGE_MARKER = 'middle_lp'
  const RIGHT_PAGE_MARKER = 'middle_rp'
  const ROW_PAGE_BREAK_SELECTOR = 'tr[class*="pagebreak"]'

  type ColumnRange = {
    start: number
    end: number
  }

  type RowRange = {
    start: number
    end: number
  }

  type PagePair = {
    left: HTMLElement
    right: HTMLElement
  }

  function closestByClass(element: Element, className: string): HTMLElement | undefined {
    let current: Element | null = element

    while (current) {
      if (current.classList.contains(className)) {
        return current as HTMLElement
      }

      current = current.parentElement
    }

    return undefined
  }

  function removeElement(element: Element): void {
    element.parentNode?.removeChild(element)
  }

  function getMarkerBoundary(table: HTMLTableElement): number | undefined {
    let boundary: number | undefined

    for (const row of Array.from(table.rows)) {
      const cells = Array.from(row.cells)
      const leftMarkerIndex = cells.findIndex((cell) => cell.classList.contains(LEFT_PAGE_MARKER))
      const rightMarkerIndex = cells.findIndex((cell) => cell.classList.contains(RIGHT_PAGE_MARKER))

      if (leftMarkerIndex < 0 || rightMarkerIndex !== leftMarkerIndex + 1) {
        return undefined
      }

      const rowBoundary = cells
        .slice(0, leftMarkerIndex + 1)
        .reduce((column, cell) => column + cell.colSpan, 0)

      const rightMarkerStart = cells
        .slice(0, rightMarkerIndex)
        .reduce((column, cell) => column + cell.colSpan, 0)

      if (
        rowBoundary !== rightMarkerStart ||
        (boundary !== undefined && boundary !== rowBoundary)
      ) {
        return undefined
      }

      boundary = rowBoundary
    }

    return boundary
  }

  function getColumnWidths(table: HTMLTableElement): number[] {
    const widths: number[] = []

    for (const column of Array.from(
      table.querySelectorAll<HTMLTableColElement>('colgroup > col')
    )) {
      const renderedWidth = column.getBoundingClientRect().width
      const computedWidth = Number.parseFloat(window.getComputedStyle(column).width)
      const width = renderedWidth || computedWidth || 1

      for (let index = 0; index < column.span; index += 1) {
        widths.push(width / column.span)
      }
    }

    return widths
  }

  function getRowHeights(table: HTMLTableElement): number[] {
    return Array.from(table.rows).map((row) => {
      const renderedHeight = row.getBoundingClientRect().height
      const computedHeight = Number.parseFloat(window.getComputedStyle(row).height)

      return renderedHeight || computedHeight || row.offsetHeight || 0
    })
  }

  function synchronizeRowHeights(leftTable: HTMLTableElement, rightTable: HTMLTableElement): void {
    const leftRowHeights = getRowHeights(leftTable)
    const rightRowHeights = getRowHeights(rightTable)
    const synchronizedHeights = leftRowHeights.map((leftHeight, index) =>
      Math.max(leftHeight, rightRowHeights[index] ?? 0)
    )

    for (const table of [leftTable, rightTable]) {
      Array.from(table.rows).forEach((row, index) => {
        const height = synchronizedHeights[index]

        if (height > 0) {
          row.style.height = `${height}px`
        }
      })
    }
  }

  function trimCells(table: HTMLTableElement, side: 'left' | 'right'): void {
    for (const row of Array.from(table.rows)) {
      const cells = Array.from(row.cells)
      const markerIndex = cells.findIndex((cell) =>
        cell.classList.contains(side === 'left' ? LEFT_PAGE_MARKER : RIGHT_PAGE_MARKER)
      )

      cells.forEach((cell, index) => {
        const keepCell = side === 'left' ? index <= markerIndex : index >= markerIndex

        if (!keepCell) {
          removeElement(cell)
        }
      })
    }
  }

  function getBodyRows(table: HTMLTableElement): HTMLTableRowElement[] {
    const bodyRows = Array.from(table.tBodies).flatMap((body) => Array.from(body.rows))

    return bodyRows.length ? bodyRows : Array.from(table.rows)
  }

  function getRowRanges(table: HTMLTableElement): RowRange[] {
    const rows = getBodyRows(table)
    const ranges: RowRange[] = []
    let start = 0

    rows.forEach((row, index) => {
      if (row.matches(ROW_PAGE_BREAK_SELECTOR)) {
        ranges.push({ start, end: index + 1 })
        start = index + 1
      }
    })

    if (start < rows.length) {
      ranges.push({ start, end: rows.length })
    }

    return ranges.length ? ranges : [{ start: 0, end: rows.length }]
  }

  function trimBodyRows(table: HTMLTableElement, range: RowRange): void {
    getBodyRows(table).forEach((row, index) => {
      if (index < range.start || index >= range.end) {
        removeElement(row)
        return
      }

      Array.from(row.classList)
        .filter((className) => className.includes('pagebreak'))
        .forEach((className) => row.classList.remove(className))
    })
  }

  function trimColumns(table: HTMLTableElement, range: ColumnRange, columnWidths: number[]): void {
    const selectedWidth = columnWidths
      .slice(range.start, range.end)
      .reduce((total, width) => total + width, 0)
    let columnIndex = 0

    for (const column of Array.from(
      table.querySelectorAll<HTMLTableColElement>('colgroup > col')
    )) {
      const columnStart = columnIndex
      const columnEnd = columnStart + column.span
      const overlapStart = Math.max(columnStart, range.start)
      const overlapEnd = Math.min(columnEnd, range.end)
      const overlap = Math.max(0, overlapEnd - overlapStart)

      columnIndex = columnEnd

      if (!overlap) {
        removeElement(column)
        continue
      }

      if (overlap === 1) {
        column.removeAttribute('span')
      } else {
        column.span = overlap
      }

      if (selectedWidth) {
        const width = columnWidths
          .slice(overlapStart, overlapEnd)
          .reduce((total, value) => total + value, 0)

        column.style.width = `${(width / selectedWidth) * 100}%`
      }
    }
  }

  function createPageContainer(
    sourceContainer: HTMLElement,
    side: 'left' | 'right',
    columnRange: ColumnRange,
    rowRange: RowRange,
    columnWidths: number[],
    sectionIndex: number
  ): HTMLElement | undefined {
    const container = sourceContainer.cloneNode(true) as HTMLElement
    const table = container.querySelector<HTMLTableElement>('table')

    if (!table) {
      return undefined
    }

    container.classList.add(
      'srl-table-container--split-page',
      `srl-table-container--split-page-${side}`
    )
    table.setAttribute('data-table-split-side', side)
    table.setAttribute('data-table-split-section', String(sectionIndex + 1))

    trimCells(table, side)
    trimColumns(table, columnRange, columnWidths)
    trimBodyRows(table, rowRange)

    return container
  }

  function createPdfPageBreak(): HTMLDivElement {
    const pageBreak = document.createElement('div')

    pageBreak.className = 'srl-pdf-pagebreak'

    return pageBreak
  }

  function findPreviousMatchingElement(
    element: Element,
    selector: string
  ): HTMLElement | undefined {
    let sibling = element.previousElementSibling

    while (sibling) {
      if (sibling.matches(selector)) {
        return sibling as HTMLElement
      }

      sibling = sibling.previousElementSibling
    }

    return undefined
  }

  function createTitleSpacer(table: HTMLTableElement): HTMLDivElement | undefined {
    if (!config.titleSpacerSourceSelector) {
      return undefined
    }

    const tableComponent = closestByClass(table, 'srl-table')
    const title = tableComponent
      ? findPreviousMatchingElement(tableComponent, config.titleSpacerSourceSelector)
      : undefined
    if (!title) return undefined

    const titleHeight = title.getBoundingClientRect().height || title.offsetHeight
    if (!titleHeight) {
      return undefined
    }

    const spacer = document.createElement('div')
    const marginGroupClasses = Array.from(title.classList).filter((className) =>
      className.startsWith('srl-margin-group-')
    )

    spacer.className = 'srl-table-split__title-spacer'
    spacer.classList.add(...marginGroupClasses)
    spacer.setAttribute('aria-hidden', 'true')
    spacer.style.height = `${titleHeight}px`

    return spacer
  }

  function findFollowingFootnoteContainer(sourceContainer: HTMLElement): Element | undefined {
    let sibling = sourceContainer.nextElementSibling

    while (sibling) {
      if (sibling.classList.contains('srl-footnote-container')) {
        return sibling
      }

      if (sibling.classList.contains('srl-table-container')) {
        return undefined
      }

      sibling = sibling.nextElementSibling
    }

    return undefined
  }

  function splitTablesAtPageMarkers(root: ParentNode = document): void {
    const tables = Array.from(root.querySelectorAll<HTMLTableElement>('table')).filter(
      (table) =>
        !closestByClass(table, 'srl-table-container--split-page') &&
        table.querySelector(`.${LEFT_PAGE_MARKER}`) &&
        table.querySelector(`.${RIGHT_PAGE_MARKER}`)
    )

    for (const table of tables) {
      const boundary = getMarkerBoundary(table)
      const columnWidths = getColumnWidths(table)

      if (!boundary || boundary >= columnWidths.length) {
        console.warn(
          'Table could not be split: middle_lp and middle_rp must be adjacent in every row.',
          table
        )
        continue
      }

      const sourceContainer = closestByClass(table, 'srl-table-container')

      if (!sourceContainer) {
        console.warn('Table could not be split: no .srl-table-container was found.', table)
        continue
      }

      const rowRanges = getRowRanges(table)
      const pagePairs = rowRanges.map((rowRange, sectionIndex): PagePair | undefined => {
        const left = createPageContainer(
          sourceContainer,
          'left',
          { start: 0, end: boundary },
          rowRange,
          columnWidths,
          sectionIndex
        )
        const right = createPageContainer(
          sourceContainer,
          'right',
          { start: boundary, end: columnWidths.length },
          rowRange,
          columnWidths,
          sectionIndex
        )

        return left && right ? { left, right } : undefined
      })

      if (pagePairs.some((pagePair) => !pagePair)) {
        console.warn('Table could not be split: the cloned table container has no table.', table)
        continue
      }

      const pages = pagePairs as PagePair[]
      const firstPage = pages[0]
      const titleSpacer = pages.length > 1 ? createTitleSpacer(table) : undefined

      closestByClass(table, 'srl-table')?.classList.add('srl-table--split-pages')

      const footnoteContainer = findFollowingFootnoteContainer(sourceContainer)

      const parent = sourceContainer.parentNode

      if (!parent) {
        console.warn('Table could not be split: its container has no parent node.', table)
        continue
      }

      parent.replaceChild(firstPage.left, sourceContainer)

      const insertionPoint = footnoteContainer
        ? footnoteContainer.nextSibling
        : firstPage.left.nextSibling

      pages.forEach((pagePair, sectionIndex) => {
        if (sectionIndex > 0) {
          parent.insertBefore(createPdfPageBreak(), insertionPoint)
          parent.insertBefore(pagePair.left, insertionPoint)
        }

        parent.insertBefore(createPdfPageBreak(), insertionPoint)

        if (sectionIndex === 0 && titleSpacer) {
          parent.insertBefore(titleSpacer, insertionPoint)
        }

        parent.insertBefore(pagePair.right, insertionPoint)

        const leftTable = pagePair.left.querySelector<HTMLTableElement>('table')
        const rightTable = pagePair.right.querySelector<HTMLTableElement>('table')

        if (leftTable && rightTable) {
          synchronizeRowHeights(leftTable, rightTable)
        }
      })
    }
  }

  function observeTables(): void {
    splitTablesAtPageMarkers()

    if ('MutationObserver' in window) {
      const observer = new MutationObserver(() => {
        splitTablesAtPageMarkers()
      })

      observer.observe(document, { childList: true, subtree: true })
    }
  }

  observeTables()

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        splitTablesAtPageMarkers()
      },
      false
    )
  }
}
