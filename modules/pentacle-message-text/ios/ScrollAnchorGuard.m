// React Native 0.81.5 is linked prebuilt. Its Fabric scroll view saves a weak
// pointer across a mount, even when the old spacer becomes an unrelated row.
// Revisit this adapter on upgrades with the fixes for recycled and stale anchors.
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <os/log.h>
#import <string.h>

@interface PentacleRowAnchor : NSObject
@property(nonatomic, weak) UIView *view;
@property(nonatomic) NSInteger tag;
@property(nonatomic) CGRect frame;
@end

@implementation PentacleRowAnchor
@end

@interface PentacleScrollAnchorGuard : NSObject
@end

@implementation PentacleScrollAnchorGuard
+ (void)load
{
  Class list = NSClassFromString(@"RCTScrollViewComponentView");
  SEL prepare = NSSelectorFromString(@"_prepareForMaintainVisibleScrollPosition");
  SEL adjust = NSSelectorFromString(@"_adjustForMaintainVisibleContentPosition");
  Method before = class_getInstanceMethod(list, prepare);
  Method after = class_getInstanceMethod(list, adjust);
  Ivar anchor = class_getInstanceVariable(list, "_firstVisibleView");
  Ivar content = class_getInstanceVariable(list, "_contentView");
  Ivar scroll = class_getInstanceVariable(list, "_scrollView");
  Ivar frame = class_getInstanceVariable(list, "_prevFirstVisibleFrame");
  NSUInteger bytes = 0;
  if (frame && !strncmp(ivar_getTypeEncoding(frame), "{CGRect=", 8)) {
    NSGetSizeAndAlignment(ivar_getTypeEncoding(frame), &bytes, NULL);
  }
  if (!before || !after || !anchor || !content || !scroll || bytes != sizeof(CGRect) ||
      ivar_getOffset(frame) + bytes > class_getInstanceSize(list)) {
    os_log_error(OS_LOG_DEFAULT, "Transcript anchor guard unavailable");
    return;
  }

  static char saved;
  void (*selectRow)(id, SEL) = (void (*)(id, SEL))method_getImplementation(before);
  void (*keepRow)(id, SEL) = (void (*)(id, SEL))method_getImplementation(after);
  method_setImplementation(before, imp_implementationWithBlock(^(UIView *listView) {
    UIScrollView *viewport = object_getIvar(listView, scroll);
    if (![listView.accessibilityIdentifier isEqualToString:@"transcript-list"] &&
        ![viewport.accessibilityIdentifier isEqualToString:@"transcript-list"]) {
      selectRow(listView, prepare);
      return;
    }
    // A transition from disabled to enabled must not revive an old selection.
    object_setIvar(listView, anchor, nil);
    selectRow(listView, prepare);
    UIView *first = object_getIvar(listView, anchor);
    UIView *container = object_getIvar(listView, content);
    NSMutableArray *rows = [NSMutableArray array];
    if (first) {
      CGFloat top = viewport.contentOffset.y;
      CGFloat bottom = top + viewport.bounds.size.height;
      BOOL reached = NO;
      for (UIView *child in container.subviews) {
        if (child == first) reached = YES;
        if (!reached || CGRectGetMaxY(child.frame) <= top || CGRectGetMinY(child.frame) >= bottom) continue;
        PentacleRowAnchor *row = [PentacleRowAnchor new];
        row.view = child;
        row.tag = child.tag;
        row.frame = child.frame;
        [rows addObject:row];
      }
    }
    objc_setAssociatedObject(listView, &saved, rows, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }));

  method_setImplementation(after, imp_implementationWithBlock(^(UIView *listView) {
    NSArray *rows = objc_getAssociatedObject(listView, &saved);
    if (!rows) {
      keepRow(listView, adjust);
      return;
    }
    objc_setAssociatedObject(listView, &saved, nil, OBJC_ASSOCIATION_ASSIGN);
    UIView *container = object_getIvar(listView, content);
    for (PentacleRowAnchor *row in rows) {
      UIView *child = row.view;
      if (!child || child.tag != row.tag || !container || child.superview != container) continue;
      if (child != object_getIvar(listView, anchor)) {
        // Give the native calculation the surviving row and its own old frame
        // together. It still decides whether position keeping is enabled.
        CGRect previous = row.frame;
        object_setIvar(listView, anchor, child);
        memcpy((char *)(__bridge void *)listView + ivar_getOffset(frame), &previous, sizeof(previous));
      }
      keepRow(listView, adjust);
      return;
    }
    // No visible row survived. Leave the reader at the current offset.
  }));
}
@end
