// The Simulator Lab as a page of its own, opened from a Hold or No-go
// result. Until the labs are connected it runs on the built-in mock source,
// and says so, so its example numbers are never read as results for the
// project.
import { Icon } from "../common/Icon";
import type { SimLabSource } from "./simlabContract.js";
import { SimulatorLab } from "./SimulatorLab.js";

export const SimulatorLabPage = ({
  projectName,
  source,
  sample,
  onBack,
}: {
  projectName: string;
  source: SimLabSource;
  /** True while the source is the built-in mock rather than the labs. */
  sample: boolean;
  onBack: () => void;
}) => (
  <section className="simlab-page">
    <button type="button" className="back-link" aria-label={`Back to the result for ${projectName}`} onClick={onBack}>
      <Icon name="arrowLeft" size={16} />
      Back to result
    </button>
    {sample && (
      <p className="simlab-page__sample callout callout--hold" role="note">
        Sample run. The Simulator Lab is not connected to the labs yet, so this shows a built-in example run, not results
        for {projectName}.
      </p>
    )}
    <SimulatorLab source={source} />
  </section>
);
