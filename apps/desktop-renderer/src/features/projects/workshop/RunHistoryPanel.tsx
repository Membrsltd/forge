import React from "react";
import { isWebMode } from "../../../web-helpers";
import { Details } from "../../common/Details";
import { PRINT_LABEL } from "../../common/print";
import { InfinityLoader } from "../../common/InfinityLoader";
import { JobExport } from "../JobExport";
import { JobExportPdf } from "../JobExportPdf";
import type { JobRecord, JobSummary, Project } from "../ProjectDetails";

export type RunHistoryPanelProps = {
  formatDate: (value: string | null) => string;
  formatStatus: (status: string) => string;
  handleViewLogs: (job: JobSummary) => Promise<void>;
  jobs: JobSummary[];
  jobsError: string | null;
  jobsLoading: boolean;
  onViewReport: (target: { projectId: string; jobId?: string | undefined; }) => void;
  project: Project;
  selectedJob: JobRecord | null;
  selectedJobExplorer: any;
  setJobs: React.Dispatch<React.SetStateAction<JobSummary[]>>;
  setJobsError: React.Dispatch<React.SetStateAction<string | null>>;
  setJobsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setSelectedJob: React.Dispatch<React.SetStateAction<JobRecord | null>>;
  setSelectedJobExplorer: React.Dispatch<any>;
};

/**
 * Every analysis run, its logs and its exports.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const RunHistoryPanel = ({
  formatDate, formatStatus, handleViewLogs, jobs, jobsError, jobsLoading, onViewReport, project,
  selectedJob, selectedJobExplorer, setJobs, setJobsError, setJobsLoading, setSelectedJob,
  setSelectedJobExplorer,
}: RunHistoryPanelProps) => (
    <div
      className="details__panel details__panel--secondary details__panel--wide"
      id="section-runs"
    >
      <div className="details__section-header">
        <h2>Run history</h2>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setJobsLoading(true);
            setSelectedJob(null);
            setSelectedJobExplorer(null);
            setJobsError(null);
            void (async () => {
              if (!window.forge?.listJobs) {
                setJobsError("Run history isn't available here.");
                setJobsLoading(false);
                return;
              }
              try {
                const items = await window.forge.listJobs(project.id);
                setJobs(items);
              } catch {
                setJobsError("Unable to load run history.");
              } finally {
                setJobsLoading(false);
              }
            })();
          }}
        >
          Refresh
        </button>
      </div>
      <Details className="details__fold" label="All runs" hint={`${jobs.length} run${jobs.length === 1 ? "" : "s"}`}>
    
        {jobsLoading ? (
          <div className="details__loader">
            <InfinityLoader label="Loading run history" />
          </div>
        ) : jobsError ? (
          <div className="details__error">{jobsError}</div>
        ) : jobs.length === 0 ? (
          <p className="details__muted">No runs recorded yet.</p>
        ) : (
          <div className="details__runs">
            {jobs.map((job) => (
              <div key={job.id} className="details__run">
                <div>
                  <span className={`details__badge details__badge--${job.status}`}>
                    {formatStatus(job.status)}
                  </span>
                  <p>Started {new Date(job.startedAt).toLocaleString()}</p>
                  <p>Ended {formatDate(job.endedAt)}</p>
                </div>
                <button type="button" className="ghost" onClick={() => handleViewLogs(job)}>
                  View logs
                </button>
              </div>
            ))}
          </div>
        )}
    
        {selectedJob && (
          <div className="details__logs">
            <div className="details__logs-header">
              <h4>Run logs</h4>
              <div className="details__log-actions">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => onViewReport({ projectId: project.id, jobId: selectedJob.id })}
                >
                  View report
                </button>
              </div>
            </div>
            <div className="details__run-export" role="group" aria-label="Export this run">
                <p className="details__run-export-hint">
                  These files hold this run&apos;s steps and technical messages, not the report. For the verdict
                  and findings, use {isWebMode() ? PRINT_LABEL : "Export PDF"} or Data (JSON) on the result page or the
                  full report.
                </p>
                <div className="details__run-export-buttons">
                <JobExportPdf
                  jobId={selectedJob.id}
                  job={selectedJob}
                  variation={selectedJobExplorer?.variation}
                  redesign={selectedJobExplorer?.redesign}
                  redesignPath={selectedJobExplorer?.redesignPath}
                  explorer={selectedJobExplorer ?? undefined}
                />
                <JobExport
                  job={selectedJob}
                  variation={selectedJobExplorer?.variation}
                  redesign={selectedJobExplorer?.redesign}
                  redesignPath={selectedJobExplorer?.redesignPath}
                  explorer={selectedJobExplorer ?? undefined}
                />
                </div>
            </div>
            <div className="details__log-body">
              {selectedJob.logs.length === 0 ? (
                <p>No logs recorded.</p>
              ) : (
                selectedJob.logs.map((log, index) => (
                  <div key={`${log.timestamp}-${index}`}>
                    {new Date(log.timestamp).toLocaleTimeString()} - {log.message}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Details>
    </div>
);
