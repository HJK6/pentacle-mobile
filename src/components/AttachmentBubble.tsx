import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { chatVideoAttachment, type ChatAttachment } from 'pentacle-chat-core';
import { MediaBubble, type MediaBubbleProps } from './MediaBubble';
import { VideoBubble } from './VideoBubble';
import { downloadAndShareAttachment, fileDisplayName, fileType, FILE_ATTACHMENT_MAX_BYTES } from '../services/fileAttachmentShare';
import { formatFileSize } from '../services/documentAttachments';
import { Tokens } from '../../constants/Colors';
import { themedStyles } from '../../constants/themes';

export interface AttachmentBubbleProps extends MediaBubbleProps {
  kind?: 'file' | 'video';
  attachment?: ChatAttachment;
  /** The operator's own row before the daemon's copy arrives: name and size, no Save. */
  pending?: boolean;
}
export function AttachmentBubble(props: AttachmentBubbleProps) {
  // A film is drawn only when the one checker accepts it; anything else stays today's file row.
  const video = props.kind === 'video' || props.kind === 'file' ? chatVideoAttachment(props.attachment) : null;
  if (video) {
    return <VideoBubble key={video.upload_id} video={video} stillUri={props.uri} testID={props.testID}
      borderColor={props.borderColor} onStillError={props.onError} />;
  }
  if (props.kind === 'file' && props.attachment && (props.pending || props.attachment.key.startsWith('local:'))) {
    return <PendingFileBubble attachment={props.attachment} testID={props.testID} borderColor={props.borderColor} />;
  }
  if (props.kind === 'file' && props.attachment) {
    return <FileBubble key={JSON.stringify([props.attachment.key, props.attachment.mime, props.attachment.filename, props.attachment.size])}
      attachment={props.attachment} testID={props.testID} borderColor={props.borderColor} />;
  }
  return <MediaBubble {...props} />;
}
function FileBubble({ attachment, testID, borderColor }: { attachment: ChatAttachment; testID: string; borderColor: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'unavailable'>('idle');
  const [message, setMessage] = useState('');
  const mounted = React.useRef(true);
  const active = React.useRef<AbortController | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current?.abort(); }; }, []);
  const name = fileDisplayName(attachment);
  const size = attachment.size ?? attachment.bytes;
  const supported = Boolean(fileType(attachment.mime) && /^[0-9a-f]{64}$/.test(attachment.key)
    && Number.isSafeInteger(size) && size && size > 0 && size <= FILE_ATTACHMENT_MAX_BYTES);
  async function share() {
    if (active.current || state === 'unavailable' || !supported) return;
    const controller = new AbortController(); active.current = controller;
    setState('busy'); setMessage('Preparing file…');
    try {
      await downloadAndShareAttachment(attachment, controller.signal);
      if (mounted.current) { setState('idle'); setMessage(''); }
    } catch (error) {
      if (!mounted.current) return;
      const code = (error as { code?: string })?.code;
      if (code === 'blob_unknown') { setState('unavailable'); setMessage('File expired or unavailable'); }
      else { setState('failed'); setMessage(code === 'sharing_unavailable' ? 'Sharing is unavailable on this device' : 'Download failed. Tap to retry'); }
    } finally { if (active.current === controller) active.current = null; }
  }
  return <View style={[styles.file, { borderColor }]} testID={`${testID}-file`}>
    <Text style={styles.name}>{name}</Text>
    <Text style={styles.details}>{attachment.mime} · {attachment.size ?? attachment.bytes ?? '?'} bytes</Text>
    {state === 'busy' ? <ActivityIndicator testID={`${testID}-file-loading`} /> : null}
    <Text accessibilityLiveRegion="polite" style={styles.details} testID={`${testID}-file-status`}>
      {!supported ? 'Unsupported attachment' : message || 'Save a copy or share'}
    </Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Save or share ${name}`}
      accessibilityState={{ disabled: !supported || state === 'busy' || state === 'unavailable', busy: state === 'busy' }}
      disabled={!supported || state === 'busy' || state === 'unavailable'}
      onPress={() => { void share(); }} testID={`${testID}-file-share`} style={styles.action}>
      <Text style={styles.actionText}>{state === 'failed' ? 'Retry' : 'Save or share'}</Text>
    </Pressable>
  </View>;
}
// A document on a row that is still sending or has failed. It shows what the
// outbox keeps (name, size) and never a local path or a Save control.
function PendingFileBubble({ attachment, testID, borderColor }: { attachment: ChatAttachment; testID: string; borderColor: string }) {
  const name = String(attachment.filename || '').split(/[\\/]/).pop() || fileDisplayName(attachment);
  const size = formatFileSize(attachment.size ?? attachment.bytes);
  return <View style={[styles.file, { borderColor }]} testID={`${testID}-file-pending`} accessibilityLabel={size ? `${name}, ${size}` : name}>
    <Text style={styles.name}>{name}</Text>
    {size ? <Text style={styles.details}>{size}</Text> : null}
  </View>;
}
const styles = themedStyles(() => ({
  file: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12, gap: 6, maxWidth: 280, marginBottom: 6, backgroundColor: Tokens.palette.attachmentFill },
  name: { color: Tokens.palette.attachmentText, fontWeight: '600' },
  details: { color: Tokens.palette.attachmentDim, fontSize: 12 },
  action: { paddingVertical: 8 },
  actionText: { color: Tokens.palette.attachmentLink, fontWeight: '600' },
}));
