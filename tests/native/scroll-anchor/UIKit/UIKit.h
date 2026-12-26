// Foundation-only view tree for the native regression. This include path is
// private to this test executable. No simulator or application is linked.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>

@interface UIView : NSObject
@property(nonatomic) NSInteger tag;
@property(nonatomic) CGRect frame;
@property(nonatomic, weak) UIView *superview;
@property(nonatomic, copy) NSArray<UIView *> *subviews;
@property(nonatomic, copy) NSString *accessibilityIdentifier;
@end
@interface UIScrollView : UIView
@property(nonatomic) CGPoint contentOffset;
@property(nonatomic) CGRect bounds;
@end
