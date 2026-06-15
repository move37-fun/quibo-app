/**
 * Reusable upload progress dialog: "Uploading N of M" with optional file name and progress bar.
 * Used by POI form (photo upload) and any other "upload N files" flow.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import {
    Dialog,
    Portal,
    ProgressBar,
    Text,
    useTheme,
} from "react-native-paper";
import { borderRadius, elevation, spacing } from "../../constants/design";
import { useTranslation } from "../../hooks/useTranslation";

export interface UploadProgressDialogProps {
  visible: boolean;
  current: number;
  total: number;
  fileName?: string;
  /** Optional title override (defaults to translations.guideStops.uploadingPhotos). */
  title?: string;
}

const styles = StyleSheet.create({
  // 16dp corner + level0 elevation — same shell as RatingDialog.
  dialog: {
    borderRadius: borderRadius.lg,
    ...elevation.level0,
  },
  uploadProgressContainer: { paddingVertical: spacing.md },
  uploadProgressText: { marginBottom: spacing.sm, textAlign: "center" },
  uploadProgressFileName: { marginBottom: spacing.md, textAlign: "center" },
  uploadProgressBar: { height: spacing.sm },
});

export function UploadProgressDialog({
  visible,
  current,
  total,
  fileName,
  title,
}: UploadProgressDialogProps) {
  const theme = useTheme();
  const { translations } = useTranslation();
  const dialogTitle = title ?? translations.guideStops.uploadingPhotos;

  return (
    <Portal>
      <Dialog visible={visible} dismissable={false} style={styles.dialog}>
        <Dialog.Title>{dialogTitle}</Dialog.Title>
        <Dialog.Content>
          <View style={styles.uploadProgressContainer}>
            <Text variant="bodyMedium" style={styles.uploadProgressText}>
              {dialogTitle} {current} {translations.common.of} {total}
            </Text>
            {fileName && (
              <Text
                variant="bodySmall"
                style={[
                  styles.uploadProgressFileName,
                  { color: theme.colors.onSurfaceVariant },
                ]}
              >
                {fileName}
              </Text>
            )}
            <ProgressBar
              progress={total > 0 ? current / total : 0}
              color={theme.colors.primary}
              style={styles.uploadProgressBar}
            />
          </View>
        </Dialog.Content>
      </Dialog>
    </Portal>
  );
}
