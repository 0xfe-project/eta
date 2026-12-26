import type { Part } from "../../../ui/components/layer-view";
import type { Styles } from "../../../ui/styles";
import { Input } from "@earendil-works/pi-tui";

const PROMPT = "› ";

export interface QueryOptions {
  query: () => string;
  typed: (value: string) => void;
  idle: () => boolean;
}

export class QueryBox implements Part {
  readonly takes = "text";
  focused = false;
  private readonly input = new Input({ prompt: PROMPT });
  private readonly styles: Styles;
  private readonly options: QueryOptions;

  constructor(styles: Styles, options: QueryOptions) {
    this.styles = styles;
    this.options = options;
  }

  handleInput(data: string): void {
    this.sync();
    this.input.handleInput(data);
    const value = this.input.getValue();
    if (value !== this.options.query()) this.options.typed(value);
  }

  private sync(): void {
    const query = this.options.query();
    if (query !== this.input.getValue()) this.input.setValue(query);
  }

  invalidate(): void {}

  render(width: number): string[] {
    this.sync();
    this.input.focused = this.focused && this.options.idle();
    return this.input
      .render(width)
      .map((line) => line.replace(PROMPT, this.styles.accent(PROMPT)));
  }
}
