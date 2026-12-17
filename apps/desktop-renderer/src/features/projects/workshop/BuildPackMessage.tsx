import React from "react";
import { exportMessageTitle } from "./workshopWording";

/** The latest export or pack message, with any technical names in a tooltip. */
export const BuildPackMessage = ({ message }: { message: string }) => (
  <div className="details__build-message" title={exportMessageTitle(message)}>
    {message}
  </div>
);
