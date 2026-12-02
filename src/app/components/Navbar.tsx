"use client";

import React, { useState } from "react";
import {
  AppBar,
  Toolbar,
  Typography,
  IconButton,
  Drawer,
  List,
  ListItem,
  ListItemText,
  Box,
  Button,
  useTheme,
  useMediaQuery,
  Container,
  Avatar,
  Menu,
  MenuItem,
  Divider,
  CircularProgress,
} from "@mui/material";
import {
  Menu as MenuIcon,
  AccountCircle,
  Dashboard,
  BookOnline,
  Person,
  ExitToApp,
  Login,
  AppRegistration,
  Payments,
  Settings as SettingsIcon,
  LockReset,
} from "@mui/icons-material";
import Link from "next/link";
import { useSession, signOut } from "next-auth/react";
import { useTenant } from "./TenantProvider";

const publicNavItems = [
  { label: "Home", href: "/" },
  { label: "Tournaments", href: "/tournaments" },

  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
];

const Navbar = () => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("xl")); // Changed to xl for better detection
  const { data: session, status } = useSession();
  // The club whose site this is: Sathiyan's own, or a partner club on its subdomain
  const tenant = useTenant();
  const navItems = tenant.isDefault ? publicNavItems : [{ label: "Home", href: "/" }];
  const logoSrc = tenant.logoUrl || (tenant.isDefault ? "/sathiyanlogo.png" : "/club-logo.svg");
  const brandName = tenant.isDefault ? "SATHIYAN SPORTS" : tenant.name.toUpperCase();

  const toggleDrawer = () => {
    setDrawerOpen(!drawerOpen);
  };

  const handleProfileMenuOpen = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleProfileMenuClose = () => {
    setAnchorEl(null);
  };

  const handleSignOut = async () => {
    await signOut({ callbackUrl: "/" });
    handleProfileMenuClose();
  };

  const isLoading = status === "loading";
  const isAuthenticated = status === "authenticated";
  const user = session?.user;
  const isAdmin = user?.role === "admin";
  const isClubAdmin = user?.role === "club_admin";
  // Coaches get the staff hub: bookings (no amounts), tournaments, attendance
  const isCoach = user?.role === "coach";
  // Finance staff get only the lending book
  const isFinance = user?.role === "finance";
  // Members of partner clubs get their club's page instead of Sathiyan's bookings
  const partnerClub = user?.club && user.club !== "sathiyan" ? user.club : null;

  // Profile menu items
  const profileMenuItems = partnerClub
    ? [
        { label: "My club", href: `/club/${partnerClub}`, icon: <Dashboard /> },
        { label: "Profile", href: "/profile", icon: <Person /> },
      ]
    : [
        { label: "Profile", href: "/profile", icon: <Person /> },
        { label: "My Bookings", href: "/my-bookings", icon: <BookOnline /> },
        { label: "My performance", href: "/performance", icon: <Dashboard /> },
        { label: "My AI Plan", href: "/coach", icon: <Dashboard /> },
      ];

  if (isClubAdmin) {
    profileMenuItems.unshift(
      { label: "Club admin", href: "/admin", icon: <Dashboard /> },
      { label: "Membership Fees", href: "/admin/fees", icon: <Payments /> },
      { label: "Verify Payments", href: "/admin/payments", icon: <Payments /> },
      { label: "Club profile & branding", href: "/admin/club", icon: <Dashboard /> },
      { label: "Prices & settings", href: "/admin/settings", icon: <Dashboard /> }
    );
  }

  if (isFinance) {
    profileMenuItems.unshift(
      { label: "Sathiyan Finance", href: "/admin/finance", icon: <Payments /> }
    );
  }

  if (isCoach) {
    profileMenuItems.unshift(
      { label: "Staff home", href: "/admin", icon: <Dashboard /> },
      { label: "Bookings", href: "/admin/manage", icon: <BookOnline /> },
      { label: "Match scores", href: "/admin/tournaments", icon: <Dashboard /> },
      { label: "Performance board", href: "/admin/performance", icon: <Dashboard /> },
      { label: "Attendance", href: "/admin/attendance", icon: <Dashboard /> }
    );
  }

  if (isAdmin) {
    profileMenuItems.unshift(
      {
        label: "Admin home",
        href: "/admin",
        icon: <Dashboard />,
      },
      {
        label: "Membership Fees",
        href: "/admin/fees",
        icon: <Payments />,
      },
      {
        label: "Verify Payments",
        href: "/admin/payments",
        icon: <Payments />,
      },
      {
        label: "Password Resets",
        href: "/admin/password-resets",
        icon: <LockReset />,
      },
      {
        label: "Prices & Settings",
        href: "/admin/settings",
        icon: <SettingsIcon />,
      },
      {
        label: "Tournament Management",
        href: "/admin/tournaments",
        icon: <Dashboard />,
      }
    );
  }

  return (
    <AppBar 
      position="sticky" 
      className="navbar-root"
    >
      <Container maxWidth="xl">
        <Toolbar 
          disableGutters
          className="navbar-toolbar"
          sx={{
            minHeight: 64,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            width: '100%',
            px: { xs: 2, sm: 3 },
          }}
        >
          {/* Logo Section - Always visible */}
          <Link href="/" className="navbar-logo-section">
            <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
              <img
                src={logoSrc}
                alt={`${tenant.name} logo`}
                className="navbar-logo-img"
                style={{
                  height: isMobile ? '32px' : '40px',
                  width: isMobile ? '32px' : '40px',
                  borderRadius: '8px',
                  marginRight: isMobile ? '8px' : '12px'
                }}
              />
              <Typography
                className="navbar-logo-text"
                variant={isMobile ? "h6" : "h5"}
                noWrap
                component="span"
                sx={{
                  fontWeight: 700,
                  color: 'white',
                  fontSize: isMobile ? '1.1rem' : '1.25rem',
                  whiteSpace: 'nowrap'
                }}
              >
                {brandName}
              </Typography>
            </Box>
          </Link>

          {/* Desktop Menu - Hidden on mobile */}
          {!isMobile && (
            <Box className="navbar-desktop-menu" sx={{ flexGrow: 1, ml: 4, display: 'flex' }}>
              {navItems.map((item) => (
                <Link key={item.label} href={item.href} passHref>
                  <Button sx={{ color: "#fff", ml: 2 }}>
                    {item.label}
                  </Button>
                </Link>
              ))}
              
              {tenant.features.bookings && (
              <Link href="/bookslot" passHref>
                <Button sx={{ color: "#fff", ml: 2 }}>
                  Book Slot
                </Button>
              </Link>
              )}

              {tenant.features.shop && (
              <Link href="/shop" passHref>
                <Button sx={{ color: "#fff", ml: 2 }}>
                  Shop
                </Button>
              </Link>
              )}
              
              {/* Members pay fees from their profile */}
              {isAuthenticated && (
                <Link href="/profile" passHref>
                  <Button sx={{ color: "#fff", ml: 2 }}>
                    💳 Pay fees
                  </Button>
                </Link>
              )}
              
              {tenant.features.coach && (<>
              <Link href="/coach" passHref>
                  <Button 
                    sx={{ 
                      color: "#fff", 
                      ml: 2,
                      display: "flex",
                      alignItems: "center",
                      gap: 1
                    }}
                    startIcon={
                      <img 
                        src="/sir-alex-anime.png" 
                        alt="Sir Alex" 
                        style={{ 
                          width: "20px", 
                          height: "20px", 
                          borderRadius: "4px" 
                        }} 
                      />
                    }
                  >
                    AI Coach
                  </Button>
                </Link>
              
              {/* S3 Fitness Plans */}
              <Link href="/s3" passHref>
                <Button sx={{ color: "#fff", ml: 2 }} startIcon={<i className="fa-solid fa-cube"></i>}>
                💪 S³ Fitness Plans
                </Button>
              </Link>
              </>)}

              {/* Admin Dashboard - Admin only */}
              {(isAdmin || isClubAdmin || isCoach || isFinance) && (
                <Link href={isFinance ? "/admin/finance" : "/admin"} passHref>
                  <Button sx={{ color: "#fff", ml: 2 }}>
                    🛠️ {isClubAdmin ? "Club admin" : isCoach ? "Staff" : isFinance ? "Finance" : "Admin"}
                  </Button>
                </Link>
              )}
            </Box>
          )}

          {/* Authentication Section */}
          <div className="navbar-auth-section">
            {isLoading ? (
              <CircularProgress size={24} color="inherit" />
            ) : isAuthenticated ? (
              // Authenticated User Menu
              <>
                <Button
                  onClick={handleProfileMenuOpen}
                  className="navbar-profile-button"
                  startIcon={
                    user?.image ? (
                      <Avatar 
                        src={user.image} 
                        className="navbar-profile-avatar"
                      />
                    ) : (
                      <AccountCircle />
                    )
                  }
                >
                  {user?.name?.split(' ')[0] || 'User'}
                </Button>

                <Menu
                  anchorEl={anchorEl}
                  open={Boolean(anchorEl)}
                  onClose={handleProfileMenuClose}
                  transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                  anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
                  className="navbar-profile-menu"
                >
                  <div className="navbar-profile-menu-header">
                    <Typography variant="subtitle2" color="text.secondary">
                      Welcome, {user?.name}
                    </Typography>
                    {user?.role && (
                      <Typography variant="caption" color="primary.main">
                        {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                      </Typography>
                    )}
                  </div>
                  <Divider />
                  
                  {profileMenuItems.map((item) => (
                    <Link key={item.label} href={item.href} passHref>
                      <MenuItem onClick={handleProfileMenuClose}>
                        <div className="navbar-menu-item-content">
                          {item.icon}
                          {item.label}
                        </div>
                      </MenuItem>
                    </Link>
                  ))}
                  
                  <Divider />
                  <MenuItem onClick={handleSignOut}>
                    <div className="navbar-menu-item-content">
                      <ExitToApp />
                      Sign Out
                    </div>
                  </MenuItem>
                </Menu>
              </>
            ) : (
              // Unauthenticated User Buttons
              <>
                <Link href="/auth/login" passHref>
                  <Button
                    variant="outlined"
                    startIcon={<Login />}
                    className="navbar-login-button"
                  >
                    Login
                  </Button>
                </Link>
                <Link href="/register" passHref>
                  <Button
                    variant="contained"
                    color="secondary"
                    startIcon={<AppRegistration />}
                    className="navbar-register-button"
                  >
                    Register
                  </Button>
                </Link>
              </>
            )}
          </div>

          {/* Mobile Menu */}
          {isMobile && (
            <IconButton
              color="inherit"
              edge="end"
              onClick={toggleDrawer}
              size="large"
              className="navbar-mobile-button"
            >
              <MenuIcon />
            </IconButton>
          )}

          {/* Mobile Drawer */}
          {isMobile && (
            <Drawer 
              anchor="right" 
              open={drawerOpen} 
              onClose={toggleDrawer}
              classes={{
                paper: 'navbar-drawer-paper'
              }}
            >
                <div className="navbar-drawer-content">
                  {/* Logo Section for Mobile */}
                  <div className="navbar-drawer-logo">
                    <img
                      src={logoSrc}
                      alt={`${tenant.name} logo`}
                      className="navbar-drawer-logo-img"
                    />
                    <Typography variant="h6" className="navbar-drawer-logo-text">
                      {brandName}
                    </Typography>
                  </div>
                  
                  {/* User Info Section for Mobile */}
                  {isAuthenticated && (
                    <div className="navbar-drawer-user-info">
                      <div className="navbar-drawer-user-content">
                        {user?.image ? (
                          <Avatar src={user.image} />
                        ) : (
                          <Avatar className="navbar-drawer-user-avatar">
                            <AccountCircle />
                          </Avatar>
                        )}
                        <div>
                          <Typography variant="subtitle1" className="navbar-drawer-user-name">
                            {user?.name}
                          </Typography>
                          <Typography variant="caption" className="navbar-drawer-user-role">
                            {(user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : "")}
                          </Typography>
                        </div>
                      </div>
                    </div>
                  )}

                  <List>
                    {navItems.map((item) => (
                      <Link key={item.label} href={item.href} passHref>
                        <ListItem button onClick={toggleDrawer}>
                          <ListItemText primary={item.label} />
                        </ListItem>
                      </Link>
                    ))}
                    
                    {tenant.features.bookings && (
                    <Link href="/bookslot" passHref>
                      <ListItem button onClick={toggleDrawer}>
                        <ListItemText primary="Book Slot" />
                      </ListItem>
                    </Link>
                    )}
                    {tenant.features.shop && (
                    <Link href="/shop" passHref>
                      <ListItem button onClick={toggleDrawer}>
                        <ListItemText primary="Shop" />
                      </ListItem>
                    </Link>
                    )}
                    
                    {/* Members pay fees from their profile */}
                    {isAuthenticated && (
                      <Link href="/profile" passHref>
                        <ListItem button onClick={toggleDrawer}>
                          <ListItemText primary="💳 Pay fees" />
                        </ListItem>
                      </Link>
                    )}
                    
                    {tenant.features.coach && (<>
                    <Link href="/coach" passHref>
                        <ListItem button onClick={toggleDrawer}>
                          <ListItemText 
                            primary={
                              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                                <img 
                                  src="/sir-alex-anime.png" 
                                  alt="Sir Alex" 
                                  style={{ 
                                    width: "16px", 
                                    height: "16px", 
                                    borderRadius: "3px" 
                                  }} 
                                />
                                AI Coach
                              </Box>
                            } 
                          />
                        </ListItem>
                      </Link>
                    
                    <Link href="/s3" passHref>
                      <ListItem button onClick={toggleDrawer}>
                        <ListItemText primary="💪 S3 Fitness Plans" />
                      </ListItem>
                    </Link>
                    </>)}

                    {isAuthenticated && (
                      <>
                        <Divider sx={{ my: 1 }} />
                        {profileMenuItems.map((item) => (
                          <Link key={item.label} href={item.href} passHref>
                            <ListItem button onClick={toggleDrawer}>
                              <ListItemText primary={item.label} />
                            </ListItem>
                          </Link>
                        ))}
                        <ListItem button onClick={handleSignOut}>
                          <ListItemText primary="Sign Out" />
                        </ListItem>
                      </>
                    )}
                  </List>

                  {/* Mobile Auth Buttons */}
                  {!isAuthenticated && (
                    <div className="navbar-drawer-auth-buttons">
                      <Link href="/auth/login" passHref>
                        <Button
                          variant="outlined"
                          fullWidth
                          startIcon={<Login />}
                          onClick={toggleDrawer}
                          className="navbar-drawer-login-button"
                        >
                          Login
                        </Button>
                      </Link>
                      <Link href="/register" passHref>
                        <Button
                          variant="contained"
                          color="secondary"
                          fullWidth
                          startIcon={<AppRegistration />}
                          onClick={toggleDrawer}
                        >
                          Register
                        </Button>
                      </Link>
                    </div>
                  )}
                </div>
              </Drawer>
          )}
        </Toolbar>
      </Container>
    </AppBar>
  );
};

export default Navbar;
