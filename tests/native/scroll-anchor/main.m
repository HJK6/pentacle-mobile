// Compile this file and the production guard with -fobjc-arc, this directory
// on the include path, and -framework Foundation -framework CoreGraphics.
#import <UIKit/UIKit.h>
#import <math.h>
#import <stdio.h>
#import <stdlib.h>

@implementation UIView
@end
@implementation UIScrollView
@end

@interface RCTScrollViewComponentView : UIView {
@public
  UIScrollView *_scrollView;
  UIView *_contentView;
  __weak UIView *_firstVisibleView;
  CGRect _prevFirstVisibleFrame;
  BOOL enabled;
}
@end

@implementation RCTScrollViewComponentView
- (void)_prepareForMaintainVisibleScrollPosition {
  if (!enabled) return;
  for (UIView *child in _contentView.subviews) {
    if (CGRectGetMaxY(child.frame) > _scrollView.contentOffset.y) {
      _firstVisibleView = child;
      _prevFirstVisibleFrame = child.frame;
      return;
    }
  }
}
- (void)_adjustForMaintainVisibleContentPosition {
  if (!enabled) return;
  CGPoint offset = _scrollView.contentOffset;
  offset.y += _firstVisibleView.frame.origin.y - _prevFirstVisibleFrame.origin.y;
  _scrollView.contentOffset = offset;
}
@end

static UIView *cell(UIView *parent, NSInteger tag, CGFloat y, CGFloat height) {
  UIView *v = [UIView new];
  v.superview = parent;
  v.tag = tag;
  v.frame = CGRectMake(0, y, 402, height);
  return v;
}

static void check(NSString *name, BOOL transcript, BOOL enabledBefore, BOOL enabledAfter,
                  CGFloat nextY, void (^change)(UIView *,UIView *), CGFloat expected) {
  RCTScrollViewComponentView *list = [RCTScrollViewComponentView new];
  list.accessibilityIdentifier = transcript ? @"transcript-list" : @"elsewhere";
  list->_scrollView = [UIScrollView new];
  list->_scrollView.contentOffset = CGPointMake(0, 6681.667);
  list->_scrollView.bounds = CGRectMake(0, 6681.667, 402, 604);
  list->_contentView = [UIView new];
  UIView *first = cell(list->_contentView, 37256, 6674, nextY - 6674);
  UIView *next = cell(list->_contentView, 37258, nextY, 42);
  list->_contentView.subviews = @[first, next];
  if (!enabledBefore) {
    // Leave a prior anchor in the native instance, then re-enable mid-mount.
    list->enabled = YES;
    [list _prepareForMaintainVisibleScrollPosition];
    [list _adjustForMaintainVisibleContentPosition];
  }
  list->enabled = enabledBefore;
  [list _prepareForMaintainVisibleScrollPosition];
  change(first, next);
  list->enabled = enabledAfter;
  [list _adjustForMaintainVisibleContentPosition];
  CGFloat actual = list->_scrollView.contentOffset.y;
  if (fabs(actual - expected) > .001) {
    fprintf(stderr, "%s failed: expected %.3f got %.3f\n", name.UTF8String, expected, actual);
    exit(1);
  }
  printf("PASS %s %.3f\n", name.UTF8String, actual);
}

int main(void) {
  @autoreleasepool {
    void (^reuse)(UIView *, UIView *) = ^(UIView *first, UIView *next) {
      first.tag = 37276;
      first.frame = CGRectMake(0, 206, 402, 42);
      next.frame = CGRectOffset(next.frame, 0, 36);
    };
    check(@"unrelated list reproduces old correction", NO, YES, YES, 8478, reuse, 213.667);
    check(@"recycled spacer without visible fallback", YES, YES, YES, 8478, reuse, 6681.667);
    check(@"next visible row moved", YES, YES, YES, 6720, reuse, 6717.667);
    check(@"no anchor before activation", YES, NO, YES, 6720, reuse, 6681.667);
    check(@"disabled during mount", YES, YES, NO, 6720, reuse, 6681.667);
    check(@"same row grew above", YES, YES, YES, 6720, ^(UIView *first, UIView *next) {
      first.frame = CGRectOffset(first.frame, 0, 80);
    }, 6761.667);
    check(@"detached row", YES, YES, YES, 6720, ^(UIView *first, UIView *next) {
      first.superview = nil;
      first.frame = CGRectZero;
    }, 6681.667);
    check(@"both views reused", YES, YES, YES, 6720, ^(UIView *first, UIView *next) {
      reuse(first, next);
      next.tag = 40000;
    }, 6681.667);
  }
  return 0;
}
