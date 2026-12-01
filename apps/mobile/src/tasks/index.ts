// Headless-safe task registry. Imported by index.ts BEFORE the router, so it must not import React or screens.
// Task bodies live in their feature modules (owners: tracking →, notifications →);
// this file only wires names to handlers and should rarely change.
import * as TaskManager from "expo-task-manager";
import { log } from "../lib/log";
import { handleNotificationTask } from "../notifications/responses";
import { handleLocationTask } from "../tracking/onLocations";
import { LOCATION_TASK, NOTIFICATION_TASK } from "./names";

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  try {
    await handleLocationTask(data, error ?? null);
  } catch (e) {
    log.error("location task failed", e);
  }
});

TaskManager.defineTask(NOTIFICATION_TASK, async ({ data, error }) => {
  try {
    await handleNotificationTask(data, error ?? null);
  } catch (e) {
    log.error("notification task failed", e);
  }
});
