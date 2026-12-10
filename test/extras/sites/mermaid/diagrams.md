---
title: Diagrams
description: Mermaid diagrams in a Markdown page.
---

A flowchart:

```mermaid
flowchart LR
  A[Write Markdown] --> B{Build}
  B -->|pages| C[Site]
  B -->|copies| D[llms.txt]
```

## Sequence

```mermaid
sequenceDiagram
  participant Reader
  participant Site
  Reader->>Site: Opens a page
  Site-->>Reader: The page and the diagram script
```

## Class

```mermaid
classDiagram
  class Page {
    +String title
    +render() String
  }
  class Site {
    +build()
  }
  Site "1" --> "*" Page : holds
```

## State

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Published : build
  Published --> Draft : edit
  Published --> [*]
```

## With a title

```mermaid title="Build steps"
flowchart TD
  Read --> Render --> Write
```

## In a note

> [!NOTE]
> A diagram in a note:
>
> ```mermaid
> pie title Pages
>   "Guides" : 12
>   "Reference" : 5
> ```

## The ELK layout

This one asks for ELK in its frontmatter, and is drawn with the default layout:

```mermaid
---
config:
  layout: elk
---
flowchart LR
  A --> B --> C
  A --> C
```

This one asks in an init line:

```mermaid
%%{init: {"flowchart": {"layout": "elk.stress"}}}%%
flowchart LR
  X --> Y
```

## A diagram that can't be drawn

Mermaid can't read this one, so its source shows, with a note:

```mermaid
flowchart LR
  A[an unclosed bracket --> B
```

<include>./_parts/steps.md</include>
